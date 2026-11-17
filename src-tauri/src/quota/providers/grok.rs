use std::{path::Path, time::Duration};

use serde_json::Value;
use zeroize::{Zeroize, Zeroizing};

use super::common::{
    duration_label, fail_outcome, from_transport_error, http_failure, number_of, ok_outcome,
    unix_seconds_to_stamp, FetchOutcome,
};
use super::http::{HttpRequest, HttpTransport};
use crate::quota::model::{
    MonetaryBalance, PlanInfo, ProviderError, ProviderId, ProviderStatus, QuotaWindow,
    SnapshotSource,
};

const URL: &str = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
const SETTINGS_URL: &str = "https://cli-chat-proxy.grok.com/v1/settings";
const PARSER: &str = "grok-billing-v2";

pub(super) struct GrokSecret {
    token: String,
}

impl Drop for GrokSecret {
    fn drop(&mut self) {
        self.token.zeroize();
    }
}

#[derive(Debug)]
pub enum ProbeError {
    SignedOut,
    Failed(String),
}

pub trait GrokProbe: Send + Sync {
    fn load_token(&self) -> Result<GrokSecret, ProbeError>;
}

pub struct SystemGrok;

impl GrokProbe for SystemGrok {
    fn load_token(&self) -> Result<GrokSecret, ProbeError> {
        let path = super::super::cli::auth_path(ProviderId::Grok).ok_or(ProbeError::SignedOut)?;
        read_token_file(&path)
    }
}

pub fn fetch(probe: &dyn GrokProbe, transport: &dyn HttpTransport) -> FetchOutcome {
    let first = match probe.load_token() {
        Ok(secret) => secret,
        Err(ProbeError::SignedOut) => return signed_out(),
        Err(ProbeError::Failed(message)) => {
            return fail_outcome(
                ProviderId::Grok,
                SnapshotSource::CliAuth,
                ProviderStatus::Error,
                "CLI_FAILED",
                message,
                true,
                None,
                None,
                false,
                false,
                None,
            );
        }
    };
    let (response, secret) = match transport.get(&request(URL, &first.token)) {
        Ok(response) if response.status != 401 => (response, first),
        Ok(_) => {
            drop(first);
            let second = match probe.load_token() {
                Ok(secret) => secret,
                Err(_) => return expired(),
            };
            match transport.get(&request(URL, &second.token)) {
                Ok(response) if response.status == 401 => return expired(),
                Ok(response) => (response, second),
                Err(error) => {
                    return from_transport_error(ProviderId::Grok, SnapshotSource::CliAuth, error)
                }
            }
        }
        Err(error) => {
            return from_transport_error(ProviderId::Grok, SnapshotSource::CliAuth, error)
        }
    };
    if !(200..300).contains(&response.status) {
        return http_failure(
            ProviderId::Grok,
            SnapshotSource::CliAuth,
            response.status,
            response.retry_after_secs,
            &response.body,
        );
    }
    match parse_billing(&response.body) {
        Ok(parsed) => ok_outcome(
            ProviderId::Grok,
            SnapshotSource::CliAuth,
            parsed.balances,
            parsed.windows,
            parsed.plan.or_else(|| fetch_plan(transport, &secret.token)),
            PARSER,
        ),
        Err(_) => fail_outcome(
            ProviderId::Grok,
            SnapshotSource::CliAuth,
            ProviderStatus::Error,
            "UNKNOWN_SCHEMA",
            "Grok 额度响应无法识别，已暂停自动刷新",
            false,
            Some(response.status),
            None,
            true,
            false,
            Some(super::common::safe_note(&response.body)),
        ),
    }
}

fn request(url: &str, token: &str) -> HttpRequest {
    HttpRequest {
        url: url.into(),
        headers: vec![
            ("Authorization".to_string(), format!("Bearer {token}")),
            ("X-XAI-Token-Auth".to_string(), "xai-grok-cli".to_string()),
            ("Accept".to_string(), "application/json".to_string()),
        ],
    }
}

fn fetch_plan(transport: &dyn HttpTransport, token: &str) -> Option<PlanInfo> {
    let response = transport
        .get_with_timeout(&request(SETTINGS_URL, token), Duration::from_secs(5))
        .ok()?;
    if !(200..300).contains(&response.status) {
        return None;
    }
    let settings: Value = serde_json::from_str(&response.body).ok()?;
    let name = settings.get("subscription_tier_display")?.as_str()?.trim();
    if name.is_empty() || name.len() > 80 || name.chars().any(char::is_control) {
        return None;
    }
    Some(PlanInfo {
        name: Some(name.into()),
        tier: None,
    })
}

fn signed_out() -> FetchOutcome {
    fail_outcome(
        ProviderId::Grok,
        SnapshotSource::CliAuth,
        ProviderStatus::NotConfigured,
        "CLI_SIGNED_OUT",
        "未检测到 Grok CLI 登录",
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
        ProviderId::Grok,
        SnapshotSource::CliAuth,
        ProviderStatus::Unauthorized,
        "AUTH_EXPIRED",
        "Grok CLI 登录已失效，请重新完成 Grok 登录",
        false,
        Some(401),
        None,
        false,
        false,
        None,
    )
}

#[derive(Debug)]
pub(super) struct ParsedBilling {
    windows: Vec<QuotaWindow>,
    balances: Vec<MonetaryBalance>,
    plan: Option<PlanInfo>,
}

pub fn parse_billing(body: &str) -> Result<ParsedBilling, ProviderError> {
    let value: Value = serde_json::from_str(body).map_err(|_| unknown())?;
    let node = value
        .get("data")
        .filter(|item| item.is_object())
        .unwrap_or(&value);
    let config = node.get("config").filter(|item| item.is_object());
    let mut parsed = config
        .and_then(parse_config_usage)
        .or_else(|| parse_usage(node))
        .or_else(|| parse_legacy(node))
        .or_else(|| parse_monthly(node))
        .unwrap_or(ParsedBilling {
            windows: Vec::new(),
            balances: Vec::new(),
            plan: None,
        });
    // A legacy credit-usage window does not identify an extra-credit wallet.
    // Only a distinctly named extra balance is eligible for that display.
    let extra = [Some(node), config].into_iter().flatten().find_map(|item| {
        item.get("extraUsageCredits")
            .or_else(|| item.get("extra_usage_credits"))
    });
    if let Some(balance) = extra.and_then(|value| {
        value
            .get("balance")
            .and_then(number_of)
            .or_else(|| number_of(value))
    }) {
        if balance >= 0.0 {
            parsed.balances.push(MonetaryBalance {
                currency: "Credits".into(),
                available: Some(balance),
                cash: None,
                granted: None,
                voucher: None,
                kind: Some("credits".into()),
            });
        }
    }
    if parsed.windows.is_empty() && parsed.balances.is_empty() {
        return Err(unknown());
    }
    if parsed.plan.is_none() {
        parsed.plan = config
            .and_then(membership_plan)
            .or_else(|| membership_plan(node))
            .or_else(|| membership_plan(&value));
    }
    Ok(parsed)
}

fn parse_config_usage(config: &Value) -> Option<ParsedBilling> {
    let used = config.get("creditUsagePercent").and_then(number_of)?;
    let period = config.get("currentPeriod")?.as_object()?;
    let date = |name| {
        period
            .get(name)?
            .as_str()
            .and_then(|text| chrono::DateTime::parse_from_rfc3339(text).ok())
    };
    let end = date("end");
    let minutes = date("start")
        .zip(end)
        .and_then(|(start, end)| u64::try_from((end - start).num_minutes()).ok())
        .filter(|&value| value > 0);
    let kind = period
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let (id, label) = match kind.as_str() {
        "weekly" | "week" => ("weekly", "每周".to_string()),
        "monthly" | "month" => ("monthly", "每月".to_string()),
        _ => match minutes {
            Some(mins) if (6 * 24 * 60..=8 * 24 * 60).contains(&mins) => ("weekly", "每周".into()),
            Some(_) => ("usage", duration_label(minutes)),
            None => ("usage", "订阅用量".into()),
        },
    };
    Some(percent_window(
        id,
        &label,
        used,
        minutes,
        end.map(|time| time.to_rfc3339()),
    ))
}

fn membership_plan(node: &Value) -> Option<PlanInfo> {
    const KEYS: [&str; 6] = [
        "planType",
        "plan_type",
        "subscription",
        "tier",
        "product",
        "plan",
    ];
    for key in KEYS {
        let Some(value) = node.get(key) else {
            continue;
        };
        let Some(name) = plan_name(value) else {
            continue;
        };
        let name = name.trim();
        if name.is_empty() {
            continue;
        }
        return Some(PlanInfo {
            name: Some(name.to_string()),
            tier: Some(name.to_string()),
        });
    }
    None
}

fn plan_name(value: &Value) -> Option<&str> {
    value
        .as_str()
        .or_else(|| value.get("name").and_then(|item| item.as_str()))
        .or_else(|| value.get("tier").and_then(|item| item.as_str()))
        .or_else(|| value.get("planType").and_then(|item| item.as_str()))
}

fn parse_legacy(node: &Value) -> Option<ParsedBilling> {
    let used = node
        .get("creditUsagePercent")
        .or_else(|| node.get("credit_usage_percent"))
        .and_then(number_of)?;
    let reset = node
        .get("resetAt")
        .or_else(|| node.get("reset_at"))
        .and_then(|item| match item {
            Value::Number(_) => number_of(item).and_then(unix_seconds_to_stamp),
            Value::String(text) => Some(text.clone()),
            _ => node
                .pointer("/currentPeriod/end")
                .or_else(|| node.pointer("/current_period/end"))
                .and_then(|item| item.as_str())
                .map(str::to_string),
        });
    Some(percent_window(
        "credits",
        "CLI 返回的用量窗口",
        used,
        None,
        reset,
    ))
}

fn parse_monthly(node: &Value) -> Option<ParsedBilling> {
    let limit = node
        .get("monthlyLimit")
        .or_else(|| node.get("monthly_limit"))
        .and_then(number_of)?;
    let used = node.get("used").and_then(number_of).unwrap_or(0.0);
    if limit <= 0.0 {
        return None;
    }
    let used_percent = (used / limit * 100.0).clamp(0.0, 100.0);
    let reset = node
        .get("billingPeriodEnd")
        .or_else(|| node.get("billing_period_end"))
        .and_then(|item| item.as_str())
        .map(str::to_string);
    let mut parsed = percent_window("credits", "每月额度", used_percent, None, reset);
    if let Some(window) = parsed.windows.first_mut() {
        window.used = Some(used);
        window.limit = Some(limit);
    }
    Some(parsed)
}

fn parse_usage(node: &Value) -> Option<ParsedBilling> {
    if let Some(windows) = node
        .get("windows")
        .or_else(|| node.get("usageWindows"))
        .and_then(|item| item.as_array())
    {
        let parsed_windows: Vec<QuotaWindow> = windows.iter().filter_map(usage_window).collect();
        if parsed_windows.is_empty() {
            return None;
        }
        return Some(ParsedBilling {
            windows: parsed_windows,
            balances: Vec::new(),
            plan: None,
        });
    }
    usage_window(node).map(|window| ParsedBilling {
        windows: vec![window],
        balances: Vec::new(),
        plan: None,
    })
}

fn usage_window(node: &Value) -> Option<QuotaWindow> {
    let used = node
        .get("usedPercent")
        .or_else(|| node.get("used_percent"))
        .and_then(number_of)?;
    let minutes = node
        .get("windowDurationMins")
        .or_else(|| node.get("window_duration_mins"))
        .and_then(|item| item.as_u64());
    let reset = node
        .get("resetsAt")
        .or_else(|| node.get("resetAt"))
        .or_else(|| node.get("reset_at"))
        .and_then(|value| {
            number_of(value)
                .and_then(unix_seconds_to_stamp)
                .or_else(|| {
                    value
                        .as_str()
                        .and_then(|text| chrono::DateTime::parse_from_rfc3339(text).ok())
                        .map(|time| time.to_rfc3339())
                })
        });
    let id = if minutes
        .map(|mins| (6 * 24 * 60..=8 * 24 * 60).contains(&mins))
        .unwrap_or(false)
    {
        "weekly"
    } else {
        "usage"
    };
    let label = duration_label(minutes);
    let mut parsed = percent_window(id, &label, used, minutes, reset);
    parsed.windows.pop()
}

fn percent_window(
    id: &str,
    label: &str,
    used_percent: f64,
    minutes: Option<u64>,
    reset_at: Option<String>,
) -> ParsedBilling {
    let used_percent = used_percent.clamp(0.0, 100.0);
    ParsedBilling {
        windows: vec![QuotaWindow {
            id: id.to_string(),
            label: label.to_string(),
            used_percent: Some(used_percent),
            remaining_percent: Some((100.0 - used_percent).clamp(0.0, 100.0)),
            used: None,
            limit: None,
            window_minutes: minutes,
            reset_at,
            unit: None,
        }],
        balances: Vec::new(),
        plan: None,
    }
}

fn unknown() -> ProviderError {
    ProviderError {
        code: "UNKNOWN_SCHEMA".to_string(),
        message: "Grok 额度响应无法识别".to_string(),
        retryable: false,
    }
}

pub fn read_token_file(path: &Path) -> Result<GrokSecret, ProbeError> {
    let raw = Zeroizing::new(std::fs::read_to_string(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ProbeError::SignedOut
        } else {
            ProbeError::Failed("无法读取 Grok 登录文件".to_string())
        }
    })?);
    let value: Value = serde_json::from_str(&raw).map_err(|_| ProbeError::SignedOut)?;
    let token = auth_token(&value)?;
    Ok(GrokSecret {
        token: token.to_owned(),
    })
}

fn auth_token(value: &Value) -> Result<&str, ProbeError> {
    let valid_key = |token: &&str| !token.is_empty() && token.bytes().all(|b| b.is_ascii_graphic());
    let mut oidc = value
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(issuer, slot)| {
            issuer.starts_with("https://auth.x.ai::") && slot["auth_mode"] == "oidc"
        })
        .filter_map(|(_, slot)| slot["key"].as_str().filter(valid_key));
    if let Some(token) = oidc.next() {
        if oidc.any(|candidate| candidate != token) {
            return Err(ProbeError::Failed(
                "检测到多个 Grok CLI 登录项，无法确定额度账号".into(),
            ));
        }
        return Ok(token);
    }
    value
        .get("access_token")
        .or_else(|| value.get("accessToken"))
        .or_else(|| value.get("key"))
        .or_else(|| value.get("token"))
        .or_else(|| value.pointer("/tokens/access_token"))
        .and_then(|item| item.as_str())
        .filter(valid_key)
        .ok_or(ProbeError::SignedOut)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    #[test]
    fn current_grok_reads_the_official_oidc_slot_and_nested_billing_window() {
        let auth = serde_json::json!({
            "https://auth.x.ai::example": {"auth_mode": "oidc", "key": "current-token", "refresh_token": "private"},
            "https://other.example::example": {"auth_mode": "oidc", "key": "unrelated"}
        });
        assert_eq!(auth_token(&auth).unwrap(), "current-token");
        let parsed = parse_billing(r#"{"config":{
            "currentPeriod":{"type":"weekly","start":"2026-11-09T00:00:00Z","end":"2026-11-16T00:00:00Z"},
            "creditUsagePercent":75.5,
            "productUsage":[{"product":"Build","usagePercent":74}],
            "prepaidBalance":{"val":10}
        }}"#).unwrap();
        let window = &parsed.windows[0];
        assert_eq!(window.id, "weekly");
        assert_eq!(window.used_percent, Some(75.5));
        assert_eq!(window.window_minutes, Some(10080));
        assert_eq!(
            window.reset_at.as_deref(),
            Some("2026-11-16T00:00:00+00:00")
        );
        assert!(parsed.balances.is_empty());
    }

    #[test]
    fn explicit_extra_credits_do_not_replace_subscription_windows() {
        let parsed = parse_billing(r#"{"windows":[{"usedPercent":42,"windowDurationMins":10080,"resetAt":"2026-11-12T00:00:00Z"}],"extraUsageCredits":{"balance":15},"creditUsagePercent":90}"#).unwrap();
        assert_eq!(parsed.windows[0].id, "weekly");
        assert_eq!(parsed.windows[0].remaining_percent, Some(58.0));
        assert!(parsed.windows[0].reset_at.is_some());
        assert_eq!(parsed.balances[0].kind.as_deref(), Some("credits"));
        assert_eq!(parsed.balances[0].available, Some(15.0));
        assert!(parse_billing(r#"{"creditUsagePercent":25}"#)
            .unwrap()
            .balances
            .is_empty());
    }

    struct Script {
        tokens: Mutex<Vec<String>>,
        reads: AtomicUsize,
        statuses: Mutex<Vec<u16>>,
        body: String,
        seen_header: Mutex<bool>,
        settings: Option<(u16, &'static str)>,
    }

    impl GrokProbe for Script {
        fn load_token(&self) -> Result<GrokSecret, ProbeError> {
            let index = self.reads.fetch_add(1, Ordering::SeqCst);
            let tokens = self.tokens.lock().expect("lock");
            let token = tokens
                .get(index)
                .cloned()
                .unwrap_or_else(|| tokens.last().cloned().unwrap_or_default());
            if token.is_empty() {
                return Err(ProbeError::SignedOut);
            }
            Ok(GrokSecret { token })
        }
    }

    impl HttpTransport for Script {
        fn get(
            &self,
            request: &HttpRequest,
        ) -> Result<super::super::http::HttpResponse, ProviderError> {
            let bearer = request.headers.iter().any(|(name, value)| {
                name.eq_ignore_ascii_case("authorization") && value.starts_with("Bearer ")
            });
            let marker = request.headers.iter().any(|(name, value)| {
                name.eq_ignore_ascii_case("x-xai-token-auth") && value == "xai-grok-cli"
            });
            *self.seen_header.lock().expect("lock") = bearer && marker;
            if request.url == SETTINGS_URL {
                let (status, body) = self.settings.expect("settings request");
                assert!(bearer && marker);
                return Ok(super::super::http::HttpResponse {
                    status,
                    body: body.into(),
                    retry_after_secs: None,
                });
            }
            assert_eq!(request.url, URL);
            let index = self.statuses.lock().expect("lock").len().saturating_sub(1);
            let status = *self
                .statuses
                .lock()
                .expect("lock")
                .get(index)
                .unwrap_or(&200);
            let mut statuses = self.statuses.lock().expect("lock");
            if !statuses.is_empty() {
                statuses.remove(0);
            }
            Ok(super::super::http::HttpResponse {
                status,
                body: self.body.clone(),
                retry_after_secs: None,
            })
        }
    }

    #[test]
    fn parsers_cover_legacy_monthly_and_usage_windows() {
        let legacy =
            parse_billing(include_str!("../fixtures/grok/credits_legacy_v1.json")).expect("legacy");
        assert_eq!(legacy.windows[0].id, "credits");
        assert_eq!(legacy.windows[0].remaining_percent, Some(64.0));
        let monthly = parse_billing(include_str!("../fixtures/grok/credits_monthly_v1.json"))
            .expect("monthly");
        assert_eq!(monthly.windows[0].limit, Some(150000.0));
        assert!(monthly.windows[0].remaining_percent.unwrap() > 70.0);
        let usage =
            parse_billing(include_str!("../fixtures/grok/usage_window_v1.json")).expect("usage");
        assert_eq!(usage.windows[0].id, "weekly");
        let unknown = parse_billing(r#"{"surprise":true}"#).expect_err("unknown");
        assert_eq!(unknown.code, "UNKNOWN_SCHEMA");
    }

    #[test]
    fn auth_file_stays_untouched_and_401_retries_once() {
        let dir = tempfile::tempdir().expect("temp");
        let path = dir.path().join("auth.json");
        std::fs::write(&path, r#"{"key":"eyJtest.payload.signature"}"#).expect("write");
        let before = std::fs::read(&path).expect("read");
        let secret = read_token_file(&path).expect("token");
        assert!(secret.token.starts_with("eyJ"));
        drop(secret);
        assert_eq!(before, std::fs::read(&path).expect("after"));
        let script = Script {
            tokens: Mutex::new(vec!["first-token".into(), "second-token".into()]),
            reads: AtomicUsize::new(0),
            statuses: Mutex::new(vec![401, 401]),
            body: include_str!("../fixtures/grok/credits_legacy_v1.json").to_string(),
            seen_header: Mutex::new(false),
            settings: None,
        };
        let outcome = fetch(&script, &script);
        assert_eq!(
            outcome.snapshot.error.as_ref().expect("error").code,
            "AUTH_EXPIRED"
        );
        assert_eq!(script.reads.load(Ordering::SeqCst), 2);
        assert!(*script.seen_header.lock().expect("lock"));
        let stored = serde_json::to_string(&outcome.snapshot).expect("json");
        assert!(!stored.contains("first-token"));
        assert!(!stored.contains("second-token"));
    }

    #[test]
    fn resolves_membership_separately_when_billing_only_returns_usage() {
        for (status, expected) in [(200, Some("SuperGrok")), (503, None)] {
            let script = Script {
                tokens: Mutex::new(vec!["synthetic-token".into()]),
                reads: AtomicUsize::new(0),
                statuses: Mutex::new(vec![200]),
                body: include_str!("../fixtures/grok/usage_window_v1.json").into(),
                seen_header: Mutex::new(false),
                settings: Some((status, r#"{"subscription_tier_display":"SuperGrok"}"#)),
            };
            let snapshot = fetch(&script, &script).snapshot;
            assert_eq!(snapshot.status, ProviderStatus::Ok);
            assert_eq!(snapshot.quota_windows[0].id, "weekly");
            assert_eq!(
                snapshot.plan.and_then(|plan| plan.name).as_deref(),
                expected
            );
            assert_eq!(script.reads.load(Ordering::SeqCst), 1);
        }
    }
    #[test]
    fn billing_keeps_membership_tier() {
        let parsed = parse_billing(
            r#"{"creditUsagePercent":12,"resetAt":"2026-10-26T00:00:00Z","planType":"supergrok"}"#,
        )
        .expect("billing");
        assert_eq!(
            parsed
                .plan
                .as_ref()
                .and_then(|plan| plan.name.clone())
                .as_deref(),
            Some("supergrok")
        );
        assert!(!parsed.windows.is_empty());
    }
}
