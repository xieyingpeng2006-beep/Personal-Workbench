use crate::quota::model::{
    MonetaryBalance, PlanInfo, ProviderError, ProviderId, ProviderSnapshot, ProviderStatus,
    QuotaWindow, SnapshotSource,
};

pub struct FetchOutcome {
    pub snapshot: ProviderSnapshot,
    pub http_status: Option<u16>,
    pub retry_after_secs: Option<u64>,
    pub schema_error: bool,
    pub timed_out: bool,
}

pub fn now_stamp() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub fn number_of(value: &serde_json::Value) -> Option<f64> {
    match value {
        serde_json::Value::Number(number) => number.as_f64(),
        serde_json::Value::String(text) => text.trim().replace(',', "").parse::<f64>().ok(),
        _ => None,
    }
    .filter(|number| number.is_finite())
}

pub fn unix_seconds_to_stamp(seconds: f64) -> Option<String> {
    chrono::DateTime::<chrono::Utc>::from_timestamp(seconds.round() as i64, 0)
        .map(|time| time.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
}

pub fn unix_millis_to_stamp(millis: f64) -> Option<String> {
    unix_seconds_to_stamp(millis / 1000.0)
}

pub fn safe_note(body: &str) -> String {
    crate::quota::logging::sanitize(body)
        .chars()
        .filter(|ch| !ch.is_control())
        .take(240)
        .collect()
}

pub fn duration_label(minutes: Option<u64>) -> String {
    match minutes {
        Some(mins) if (290..=310).contains(&mins) => "5 小时".to_string(),
        Some(mins) if (6 * 24 * 60..=8 * 24 * 60).contains(&mins) => "每周".to_string(),
        Some(mins) if mins > 0 && mins < 60 => format!("{mins} 分钟"),
        Some(mins) if mins >= 60 && mins % (24 * 60) == 0 => format!("{} 天", mins / (24 * 60)),
        Some(mins) if mins >= 60 && mins % 60 == 0 => format!("{} 小时", mins / 60),
        Some(mins) => format!("{mins} 分钟"),
        None => "额度".to_string(),
    }
}

#[allow(clippy::too_many_arguments)]
fn snapshot(
    provider: ProviderId,
    source: SnapshotSource,
    status: ProviderStatus,
    balances: Vec<MonetaryBalance>,
    windows: Vec<QuotaWindow>,
    plan: Option<PlanInfo>,
    error: Option<ProviderError>,
    parser_version: Option<&str>,
    debug_note: Option<String>,
) -> ProviderSnapshot {
    ProviderSnapshot {
        provider,
        account_id: Some(provider.as_str().to_string()),
        display_name: provider.display_name().to_string(),
        status,
        source,
        plan,
        monetary_balances: balances,
        quota_windows: windows,
        subscription_resets: None,
        last_updated: Some(now_stamp()),
        error,
        parser_version: parser_version.map(str::to_string),
        debug_note,
    }
}

pub fn ok_outcome(
    provider: ProviderId,
    source: SnapshotSource,
    balances: Vec<MonetaryBalance>,
    windows: Vec<QuotaWindow>,
    plan: Option<PlanInfo>,
    parser_version: &str,
) -> FetchOutcome {
    FetchOutcome {
        snapshot: snapshot(
            provider,
            source,
            ProviderStatus::Ok,
            balances,
            windows,
            plan,
            None,
            Some(parser_version),
            None,
        ),
        http_status: Some(200),
        retry_after_secs: None,
        schema_error: false,
        timed_out: false,
    }
}

#[allow(clippy::too_many_arguments)]
pub fn fail_outcome(
    provider: ProviderId,
    source: SnapshotSource,
    status: ProviderStatus,
    code: &str,
    message: impl Into<String>,
    retryable: bool,
    http_status: Option<u16>,
    retry_after_secs: Option<u64>,
    schema_error: bool,
    timed_out: bool,
    debug_note: Option<String>,
) -> FetchOutcome {
    FetchOutcome {
        snapshot: snapshot(
            provider,
            source,
            status,
            Vec::new(),
            Vec::new(),
            None,
            Some(ProviderError {
                code: code.to_string(),
                message: message.into(),
                retryable,
            }),
            None,
            debug_note,
        ),
        http_status,
        retry_after_secs,
        schema_error,
        timed_out,
    }
}

pub fn from_transport_error(
    provider: ProviderId,
    source: SnapshotSource,
    error: ProviderError,
) -> FetchOutcome {
    let timed_out = error.code == "TIMEOUT";
    fail_outcome(
        provider,
        source,
        ProviderStatus::Error,
        &error.code,
        error.message,
        error.retryable,
        None,
        None,
        false,
        timed_out,
        None,
    )
}

pub fn http_failure(
    provider: ProviderId,
    source: SnapshotSource,
    response_status: u16,
    retry_after_secs: Option<u64>,
    body: &str,
) -> FetchOutcome {
    let (status, code, retryable, message) = match response_status {
        401 => (
            ProviderStatus::Unauthorized,
            "UNAUTHORIZED",
            false,
            format!("{} 认证失败", provider.display_name()),
        ),
        403 => (
            ProviderStatus::Unauthorized,
            "FORBIDDEN",
            false,
            format!("{} 没有访问额度接口的权限", provider.display_name()),
        ),
        429 => (
            ProviderStatus::Warning,
            "RATE_LIMITED",
            true,
            format!("{} 请求过于频繁", provider.display_name()),
        ),
        _ => (
            ProviderStatus::Error,
            "HTTP_ERROR",
            true,
            format!(
                "{} 请求失败（HTTP {}）",
                provider.display_name(),
                response_status
            ),
        ),
    };
    let note = if body.trim().is_empty() {
        None
    } else {
        Some(safe_note(body))
    };
    fail_outcome(
        provider,
        source,
        status,
        code,
        message,
        retryable,
        Some(response_status),
        retry_after_secs,
        false,
        false,
        note,
    )
}

pub fn shell_snapshot(provider: ProviderId) -> ProviderSnapshot {
    let (code, message, source) = match provider.kind() {
        crate::quota::model::ProviderKind::ApiKey => (
            "NOT_CONFIGURED",
            "未配置 API Key",
            SnapshotSource::OfficialApi,
        ),
        crate::quota::model::ProviderKind::Cli => (
            "CLI_NOT_CONNECTED",
            "尚未读取本机 CLI 登录状态",
            SnapshotSource::Cli,
        ),
    };
    ProviderSnapshot {
        provider,
        account_id: Some(provider.as_str().to_string()),
        display_name: provider.display_name().to_string(),
        status: ProviderStatus::NotConfigured,
        source,
        plan: None,
        monetary_balances: Vec::new(),
        quota_windows: Vec::new(),
        subscription_resets: None,
        last_updated: None,
        error: Some(ProviderError {
            code: code.to_string(),
            message: message.to_string(),
            retryable: false,
        }),
        parser_version: None,
        debug_note: None,
    }
}
