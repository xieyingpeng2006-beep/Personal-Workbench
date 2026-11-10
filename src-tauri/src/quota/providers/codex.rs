use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use zeroize::Zeroize;

use super::common::{
    duration_label, fail_outcome, from_transport_error, http_failure, number_of, ok_outcome,
    unix_seconds_to_stamp, FetchOutcome,
};
use super::http::{HttpRequest, HttpTransport};
use crate::quota::model::{
    MonetaryBalance, PlanInfo, ProviderError, ProviderId, ProviderSnapshot, ProviderStatus,
    QuotaWindow, SnapshotSource,
};

const WHAM_URL: &str = "https://chatgpt.com/backend-api/wham/usage";
const PARSER: &str = "codex-rate-limits-v1";

pub struct ParsedQuota {
    pub windows: Vec<QuotaWindow>,
    pub balances: Vec<MonetaryBalance>,
    pub plan: Option<PlanInfo>,
}

pub(super) struct CodexSecret {
    token: String,
    account_id: Option<String>,
}

impl Drop for CodexSecret {
    fn drop(&mut self) {
        self.token.zeroize();
        if let Some(account) = &mut self.account_id {
            account.zeroize();
        }
    }
}

#[derive(Debug)]
pub enum ProbeError {
    MissingCli,
    SignedOut,
    #[allow(dead_code)]
    Expired,
    Failed(String),
}

pub trait CodexProbe: Send + Sync {
    fn rate_limits(&self) -> Result<Value, ProbeError>;
    fn read_auth(&self) -> Result<CodexSecret, ProbeError>;
}

pub struct SystemCodex;

impl CodexProbe for SystemCodex {
    fn rate_limits(&self) -> Result<Value, ProbeError> {
        let program = find_codex().ok_or(ProbeError::MissingCli)?;
        run_app_server(&program)
    }

    fn read_auth(&self) -> Result<CodexSecret, ProbeError> {
        let path = auth_path().ok_or(ProbeError::SignedOut)?;
        read_auth_file(&path)
    }
}

pub fn fetch(
    probe: &dyn CodexProbe,
    transport: &dyn HttpTransport,
    cache: Option<&ProviderSnapshot>,
) -> FetchOutcome {
    let probe_result = probe.rate_limits();
    let missing_cli = matches!(probe_result, Err(ProbeError::MissingCli));
    let primary = match probe_result {
        Ok(value) => match parse_rate_limits(&value) {
            Ok(parsed) => Some(ok_outcome(
                ProviderId::Codex,
                SnapshotSource::Cli,
                parsed.balances,
                parsed.windows,
                parsed.plan,
                PARSER,
            )),
            Err(error) => Some(schema_outcome(
                SnapshotSource::Cli,
                error,
                &value.to_string(),
            )),
        },
        Err(ProbeError::MissingCli) => None,
        Err(ProbeError::SignedOut) | Err(ProbeError::Expired) | Err(ProbeError::Failed(_)) => None,
    };
    if let Some(outcome) = primary {
        if outcome.snapshot.status == ProviderStatus::Ok {
            return outcome;
        }
        if outcome.schema_error {
            return attach_cache(outcome, cache);
        }
    }
    let secret = match probe.read_auth() {
        Ok(secret) => secret,
        Err(ProbeError::MissingCli) => return attach_cache(cli_missing(), cache),
        Err(ProbeError::SignedOut) => {
            if missing_cli {
                return attach_cache(cli_missing(), cache);
            }
            return attach_cache(signed_out(), cache);
        }
        Err(ProbeError::Expired) => return attach_cache(expired(), cache),
        Err(ProbeError::Failed(message)) => {
            return attach_cache(
                fail_outcome(
                    ProviderId::Codex,
                    SnapshotSource::Cli,
                    ProviderStatus::Error,
                    "CLI_FAILED",
                    message,
                    true,
                    None,
                    None,
                    false,
                    false,
                    None,
                ),
                cache,
            );
        }
    };
    let mut headers = vec![
        (
            "Authorization".to_string(),
            format!("Bearer {}", secret.token),
        ),
        ("Accept".to_string(), "application/json".to_string()),
    ];
    if let Some(account) = &secret.account_id {
        if !account.is_empty() {
            headers.push(("ChatGPT-Account-Id".to_string(), account.clone()));
        }
    }
    let response = transport.get(&HttpRequest {
        url: WHAM_URL.to_string(),
        headers,
    });
    drop(secret);
    let response = match response {
        Ok(response) => response,
        Err(error) => {
            return attach_cache(
                from_transport_error(ProviderId::Codex, SnapshotSource::CliAuth, error),
                cache,
            )
        }
    };
    if response.status == 401 || response.status == 403 {
        return attach_cache(expired(), cache);
    }
    if !(200..300).contains(&response.status) {
        return attach_cache(
            http_failure(
                ProviderId::Codex,
                SnapshotSource::CliAuth,
                response.status,
                response.retry_after_secs,
                &response.body,
            ),
            cache,
        );
    }
    match parse_wham_body(&response.body) {
        Ok(parsed) => ok_outcome(
            ProviderId::Codex,
            SnapshotSource::CliAuth,
            parsed.balances,
            parsed.windows,
            parsed.plan,
            "codex-wham-v1",
        ),
        Err(error) => attach_cache(
            schema_outcome(SnapshotSource::CliAuth, error, &response.body),
            cache,
        ),
    }
}

fn cli_missing() -> FetchOutcome {
    fail_outcome(
        ProviderId::Codex,
        SnapshotSource::Cli,
        ProviderStatus::NotConfigured,
        "CLI_MISSING",
        "未检测到 Codex CLI",
        false,
        None,
        None,
        false,
        false,
        None,
    )
}

fn signed_out() -> FetchOutcome {
    fail_outcome(
        ProviderId::Codex,
        SnapshotSource::Cli,
        ProviderStatus::NotConfigured,
        "CLI_SIGNED_OUT",
        "Codex CLI 尚未登录",
        false,
        None,
        None,
        false,
        false,
        None,
    )
}

fn expired() -> FetchOutcome {
    fail_outcome(
        ProviderId::Codex,
        SnapshotSource::CliAuth,
        ProviderStatus::Unauthorized,
        "AUTH_EXPIRED",
        "Codex 登录已失效，请重新运行 codex 登录",
        false,
        Some(401),
        None,
        false,
        false,
        None,
    )
}

fn schema_outcome(source: SnapshotSource, error: ProviderError, body: &str) -> FetchOutcome {
    fail_outcome(
        ProviderId::Codex,
        source,
        ProviderStatus::Error,
        &error.code,
        error.message,
        false,
        Some(200),
        None,
        true,
        false,
        Some(super::common::safe_note(body)),
    )
}

fn attach_cache(mut outcome: FetchOutcome, cache: Option<&ProviderSnapshot>) -> FetchOutcome {
    let Some(cache) = cache else {
        return outcome;
    };
    if cache.status != ProviderStatus::Ok {
        return outcome;
    }
    if outcome.snapshot.monetary_balances.is_empty() {
        outcome.snapshot.monetary_balances = cache.monetary_balances.clone();
    }
    if outcome.snapshot.quota_windows.is_empty() {
        outcome.snapshot.quota_windows = cache.quota_windows.clone();
    }
    if outcome
        .snapshot
        .error
        .as_ref()
        .map(|error| error.retryable)
        .unwrap_or(false)
    {
        outcome.snapshot.source = SnapshotSource::LocalCache;
        outcome.snapshot.status = ProviderStatus::Warning;
    }
    outcome
}

pub fn parse_rate_limits(value: &Value) -> Result<ParsedQuota, ProviderError> {
    let mut parsed = ParsedQuota {
        windows: Vec::new(),
        balances: Vec::new(),
        plan: None,
    };
    if let Some(map) = value
        .get("rateLimitsByLimitId")
        .and_then(|item| item.as_object())
    {
        if !map.is_empty() {
            for (id, snapshot) in map {
                push_snapshot(id, snapshot, &mut parsed);
            }
            if !parsed.windows.is_empty() || !parsed.balances.is_empty() {
                return Ok(parsed);
            }
        }
    }
    if let Some(snapshot) = value.get("rateLimits").filter(|item| item.is_object()) {
        let id = snapshot
            .get("limitId")
            .and_then(|item| item.as_str())
            .unwrap_or("codex");
        push_snapshot(id, snapshot, &mut parsed);
        if !parsed.windows.is_empty() || !parsed.balances.is_empty() {
            return Ok(parsed);
        }
    }
    parse_wham(value)
}

pub fn parse_wham_body(body: &str) -> Result<ParsedQuota, ProviderError> {
    let value: Value = serde_json::from_str(body).map_err(|_| unknown())?;
    parse_wham(&value)
}

fn parse_wham(value: &Value) -> Result<ParsedQuota, ProviderError> {
    if let Ok(parsed) = parse_rate_limits_shallow(value) {
        return Ok(parsed);
    }
    let mut parsed = ParsedQuota {
        windows: Vec::new(),
        balances: Vec::new(),
        plan: None,
    };
    if let Some(plan) = value
        .get("plan_type")
        .or_else(|| value.get("planType"))
        .and_then(|item| item.as_str())
    {
        parsed.plan = Some(PlanInfo {
            name: Some(plan.to_string()),
            tier: Some(plan.to_string()),
        });
    }
    let root = value
        .get("rate_limit")
        .or_else(|| value.get("rateLimit"))
        .unwrap_or(value);
    push_named_window(&mut parsed, root, "primary_window", "primary", "5 小时");
    push_named_window(&mut parsed, root, "secondary_window", "weekly", "每周");
    push_named_window(&mut parsed, root, "primaryWindow", "primary", "5 小时");
    push_named_window(&mut parsed, root, "secondaryWindow", "weekly", "每周");
    if let Some(credits) = value.get("credits").or_else(|| root.get("credits")) {
        push_credits(credits, &mut parsed);
    }
    if parsed.windows.is_empty() && parsed.balances.is_empty() {
        return Err(unknown());
    }
    Ok(parsed)
}

fn parse_rate_limits_shallow(value: &Value) -> Result<ParsedQuota, ProviderError> {
    if value.get("rateLimits").is_some() || value.get("rateLimitsByLimitId").is_some() {
        return Err(unknown());
    }
    Err(unknown())
}

fn push_snapshot(limit_id: &str, snapshot: &Value, parsed: &mut ParsedQuota) {
    if parsed.plan.is_none() {
        if let Some(plan) = snapshot.get("planType").and_then(|item| item.as_str()) {
            parsed.plan = Some(PlanInfo {
                name: Some(plan.to_string()),
                tier: Some(plan.to_string()),
            });
        }
    }
    let name = snapshot
        .get("limitName")
        .and_then(|item| item.as_str())
        .filter(|text| !text.is_empty());
    let primary = snapshot.get("primary").filter(|item| item.is_object());
    let secondary = snapshot.get("secondary").filter(|item| item.is_object());
    if let Some(primary) = primary {
        let label = name
            .map(str::to_string)
            .unwrap_or_else(|| duration_label(minutes_of(primary)));
        push_window(&mut parsed.windows, limit_id, label, primary);
    }
    if let Some(secondary) = secondary {
        let label = duration_label(minutes_of(secondary));
        push_window(
            &mut parsed.windows,
            &format!("{limit_id}-secondary"),
            label,
            secondary,
        );
    }
    if primary.is_none() && secondary.is_none() {
        let label = name
            .map(str::to_string)
            .unwrap_or_else(|| duration_label(minutes_of(snapshot)));
        push_window(&mut parsed.windows, limit_id, label, snapshot);
    }
    if let Some(credits) = snapshot.get("credits") {
        push_credits(credits, parsed);
    }
}

fn push_named_window(
    parsed: &mut ParsedQuota,
    root: &Value,
    field: &str,
    id: &str,
    fallback: &str,
) {
    let Some(node) = root.get(field).filter(|item| item.is_object()) else {
        return;
    };
    let label = duration_label(minutes_of(node));
    let label = if label == "额度" {
        fallback.to_string()
    } else {
        label
    };
    push_window(&mut parsed.windows, id, label, node);
}

fn push_window(windows: &mut Vec<QuotaWindow>, id: &str, label: String, node: &Value) {
    let Some(used) = node
        .get("usedPercent")
        .or_else(|| node.get("used_percent"))
        .and_then(number_of)
    else {
        return;
    };
    let used = used.clamp(0.0, 100.0);
    let minutes = minutes_of(node);
    let reset = node
        .get("resetsAt")
        .or_else(|| node.get("reset_at"))
        .or_else(|| node.get("resetAt"))
        .and_then(number_of)
        .and_then(unix_seconds_to_stamp);
    windows.push(QuotaWindow {
        id: id.to_string(),
        label,
        used_percent: Some(used),
        remaining_percent: Some((100.0 - used).clamp(0.0, 100.0)),
        used: None,
        limit: None,
        window_minutes: minutes,
        reset_at: reset,
        unit: None,
    });
}

fn minutes_of(node: &Value) -> Option<u64> {
    node.get("windowDurationMins")
        .or_else(|| node.get("window_duration_mins"))
        .and_then(|value| value.as_u64())
        .or_else(|| {
            node.get("limit_window_seconds")
                .or_else(|| node.get("limitWindowSeconds"))
                .and_then(number_of)
                .map(|seconds| (seconds / 60.0).round() as u64)
        })
}

fn push_credits(credits: &Value, parsed: &mut ParsedQuota) {
    if let Some(balance) = credits.get("balance").and_then(number_of) {
        parsed.balances.push(MonetaryBalance {
            currency: "USD".to_string(),
            available: Some(balance),
            cash: None,
            granted: None,
            voucher: None,
            kind: Some("credits".to_string()),
        });
    }
    push_window(
        &mut parsed.windows,
        "credits",
        "Credits".to_string(),
        credits,
    );
}

fn unknown() -> ProviderError {
    ProviderError {
        code: "UNKNOWN_SCHEMA".to_string(),
        message: "Codex 额度响应无法识别，已暂停自动刷新".to_string(),
        retryable: false,
    }
}

pub fn read_auth_file(path: &Path) -> Result<CodexSecret, ProbeError> {
    let raw = std::fs::read_to_string(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ProbeError::SignedOut
        } else {
            ProbeError::Failed("无法读取 Codex 登录文件".to_string())
        }
    })?;
    let value: Value = serde_json::from_str(&raw).map_err(|_| ProbeError::SignedOut)?;
    let token = value
        .pointer("/tokens/access_token")
        .or_else(|| value.get("access_token"))
        .and_then(|item| item.as_str())
        .unwrap_or("")
        .to_string();
    if token.is_empty() {
        return Err(ProbeError::SignedOut);
    }
    let account_id = value
        .pointer("/tokens/account_id")
        .and_then(|item| item.as_str())
        .map(str::to_string);
    Ok(CodexSecret { token, account_id })
}

fn auth_path() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))?;
    Some(home.join(".codex").join("auth.json"))
}

fn find_codex() -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    let dirs: Vec<PathBuf> = std::env::split_paths(&paths).collect();
    for dir in &dirs {
        let exe = dir.join("codex.exe");
        if exe.is_file() {
            return Some(exe);
        }
    }
    for dir in &dirs {
        let plain = dir.join("codex");
        if plain.is_file() {
            return Some(plain);
        }
    }
    None
}

fn run_app_server(program: &Path) -> Result<Value, ProbeError> {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .arg("app-server")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| ProbeError::Failed("无法启动 codex app-server".to_string()))?;
    let result = query_app_server(&mut child);
    let _ = child.kill();
    let _ = child.wait();
    result
}

fn query_app_server(child: &mut std::process::Child) -> Result<Value, ProbeError> {
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| ProbeError::Failed("codex app-server 没有标准输入".to_string()))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| ProbeError::Failed("codex app-server 没有标准输出".to_string()))?;
    let (tx, rx) = mpsc::sync_channel(16);
    thread::spawn(move || read_messages(stdout, tx));
    let deadline = Instant::now() + Duration::from_secs(12);
    if write_message(&mut stdin, &json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "clientInfo": {"name": "personal-workbench", "title": "Personal Workbench", "version": "0.1.0"},
            "capabilities": {"experimentalApi": true}
        }
    })).is_err() {
        return Err(ProbeError::Failed("无法向 codex app-server 发送初始化".to_string()));
    }
    let init = wait_id(&rx, 1, deadline)?;
    if init.get("error").is_some() {
        return Err(map_rpc_error(&init));
    }
    let _ = write_message(
        &mut stdin,
        &json!({"jsonrpc": "2.0", "method": "initialized"}),
    );
    if write_message(
        &mut stdin,
        &json!({"jsonrpc": "2.0", "id": 2, "method": "account/rateLimits/read", "params": {}}),
    )
    .is_err()
    {
        return Err(ProbeError::Failed("无法读取 Codex 额度".to_string()));
    }
    let limits = wait_id(&rx, 2, deadline)?;
    if limits.get("error").is_some() {
        return Err(map_rpc_error(&limits));
    }
    Ok(limits.get("result").cloned().unwrap_or(limits))
}

fn write_message(stdin: &mut impl Write, value: &Value) -> Result<(), ProbeError> {
    writeln!(stdin, "{value}")
        .map_err(|_| ProbeError::Failed("codex app-server 写入失败".to_string()))
}

fn wait_id(rx: &mpsc::Receiver<Value>, id: i64, deadline: Instant) -> Result<Value, ProbeError> {
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(ProbeError::Failed("codex app-server 超时".to_string()));
        }
        match rx.recv_timeout(remaining) {
            Ok(value) => {
                if value.get("id").and_then(|item| item.as_i64()) == Some(id) {
                    return Ok(value);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                return Err(ProbeError::Failed("codex app-server 超时".to_string()))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err(ProbeError::Failed("codex app-server 已退出".to_string()))
            }
        }
    }
}

fn map_rpc_error(value: &Value) -> ProbeError {
    let message = value
        .pointer("/error/message")
        .or_else(|| value.get("message"))
        .and_then(|item| item.as_str())
        .unwrap_or("codex app-server 返回错误");
    let lower = message.to_ascii_lowercase();
    if lower.contains("login")
        || lower.contains("sign")
        || lower.contains("unauthor")
        || lower.contains("auth")
    {
        ProbeError::SignedOut
    } else {
        ProbeError::Failed("Codex app-server 返回错误".into())
    }
}

fn read_messages(stdout: std::process::ChildStdout, tx: mpsc::SyncSender<Value>) {
    let mut reader = BufReader::new(stdout);
    loop {
        let mut line = String::new();
        let read = (&mut reader)
            .take(2 * 1024 * 1024)
            .read_line(&mut line)
            .unwrap_or(0);
        if read == 0 || !line.ends_with('\n') {
            break;
        }
        let trimmed = line.trim();
        if trimmed.starts_with('{') {
            if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
                if tx.send(value).is_err() {
                    break;
                }
            }
            continue;
        }
        if trimmed.to_ascii_lowercase().starts_with("content-length:") {
            let length = trimmed
                .split(':')
                .nth(1)
                .and_then(|text| text.trim().parse::<usize>().ok())
                .unwrap_or(0);
            let mut blank = String::new();
            if reader.read_line(&mut blank).unwrap_or(0) == 0 {
                break;
            }
            if length == 0 || length > 1_000_000 {
                continue;
            }
            let mut body = vec![0_u8; length];
            if reader.read_exact(&mut body).is_err() {
                break;
            }
            if let Ok(value) = serde_json::from_slice::<Value>(&body) {
                if tx.send(value).is_err() {
                    break;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct Script {
        limits: Mutex<Result<Value, String>>,
        auth: Mutex<Result<(String, Option<String>), String>>,
        wham_status: u16,
        wham_body: String,
    }

    impl CodexProbe for Script {
        fn rate_limits(&self) -> Result<Value, ProbeError> {
            match &*self.limits.lock().expect("lock") {
                Ok(value) => Ok(value.clone()),
                Err(kind) if kind == "missing" => Err(ProbeError::MissingCli),
                Err(kind) if kind == "signedout" => Err(ProbeError::SignedOut),
                Err(message) => Err(ProbeError::Failed(message.clone())),
            }
        }
        fn read_auth(&self) -> Result<CodexSecret, ProbeError> {
            match &*self.auth.lock().expect("lock") {
                Ok((token, account)) => Ok(CodexSecret {
                    token: token.clone(),
                    account_id: account.clone(),
                }),
                Err(kind) if kind == "signedout" => Err(ProbeError::SignedOut),
                Err(message) => Err(ProbeError::Failed(message.clone())),
            }
        }
    }

    impl HttpTransport for Script {
        fn get(
            &self,
            request: &HttpRequest,
        ) -> Result<super::super::http::HttpResponse, ProviderError> {
            let auth = request
                .headers
                .iter()
                .find(|(name, _)| name.eq_ignore_ascii_case("authorization"))
                .map(|(_, value)| value.clone())
                .unwrap_or_default();
            if auth.contains("expired") {
                return Ok(super::super::http::HttpResponse {
                    status: 401,
                    body: String::new(),
                    retry_after_secs: None,
                });
            }
            assert!(request.url.contains("wham/usage"));
            Ok(super::super::http::HttpResponse {
                status: self.wham_status,
                body: self.wham_body.clone(),
                retry_after_secs: None,
            })
        }
    }

    #[test]
    fn prefers_rate_limits_by_limit_id_and_dynamic_windows() {
        let body = include_str!("../fixtures/codex/rate_limits_v1.json");
        let value: Value = serde_json::from_str(body).expect("json");
        let parsed = parse_rate_limits(&value).expect("parse");
        assert!(parsed
            .windows
            .iter()
            .any(|window| window.id == "codex" && window.window_minutes == Some(10080)));
        assert!(parsed
            .windows
            .iter()
            .any(|window| window.label.contains("Spark") || window.id.contains("bengalfox")));
        assert!(parsed.plan.is_some());
    }

    #[test]
    fn auth_file_is_read_only_and_token_never_enters_the_snapshot() {
        let dir = tempfile::tempdir().expect("temp");
        let path = dir.path().join("auth.json");
        std::fs::write(
            &path,
            r#"{"tokens":{"access_token":"sk-codex-test-token","account_id":"acct"}}"#,
        )
        .expect("write");
        let before = std::fs::read(&path).expect("read");
        let secret = read_auth_file(&path).expect("auth");
        assert_eq!(secret.token, "sk-codex-test-token");
        drop(secret);
        let after = std::fs::read(&path).expect("read again");
        assert_eq!(before, after);
        let probe = Script {
            limits: Mutex::new(Err("missing".into())),
            auth: Mutex::new(Ok(("sk-codex-test-token".into(), None))),
            wham_status: 200,
            wham_body: include_str!("../fixtures/codex/wham_v1.json").to_string(),
        };
        let outcome = fetch(&probe, &probe, None);
        let stored = serde_json::to_string(&outcome.snapshot).expect("json");
        assert!(!stored.contains("sk-codex-test-token"));
        assert_eq!(outcome.snapshot.source, SnapshotSource::CliAuth);
        assert!(outcome.snapshot.quota_windows.len() >= 2);
    }

    #[test]
    fn expired_login_does_not_retry_forever_and_missing_cli_is_explicit() {
        let probe = Script {
            limits: Mutex::new(Err("missing".into())),
            auth: Mutex::new(Ok(("expired-token".into(), None))),
            wham_status: 200,
            wham_body: "{}".into(),
        };
        let outcome = fetch(&probe, &probe, None);
        assert_eq!(
            outcome.snapshot.error.as_ref().expect("error").code,
            "AUTH_EXPIRED"
        );
        assert!(!outcome.snapshot.error.as_ref().expect("error").retryable);
        let missing = Script {
            limits: Mutex::new(Err("missing".into())),
            auth: Mutex::new(Err("signedout".into())),
            wham_status: 200,
            wham_body: "{}".into(),
        };
        let outcome = fetch(&missing, &missing, None);
        assert_eq!(
            outcome.snapshot.error.as_ref().expect("error").code,
            "CLI_MISSING"
        );
    }
}
