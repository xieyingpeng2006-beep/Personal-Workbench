use super::common::{
    duration_label, fail_outcome, http_failure, number_of, ok_outcome, unix_millis_to_stamp,
    unix_seconds_to_stamp, FetchOutcome,
};
use super::http::{HttpRequest, HttpResponse, HttpTransport};
use crate::llm_providers::GlmRegion;
use crate::quota::model::{
    MonetaryBalance, PlanInfo, ProviderError, ProviderId, ProviderStatus, QuotaWindow,
    SnapshotSource,
};

const ACCOUNT_PATH: &str = "/api/biz/account/query-customer-account-report";
const PACKS_PATH: &str = "/api/biz/tokenAccounts/list/my";
const QUOTA_PATH: &str = "/api/monitor/usage/quota/limit";
#[cfg(test)]
const ACCOUNT_URL: &str = "https://open.bigmodel.cn/api/biz/account/query-customer-account-report";
#[cfg(test)]
const PACKS_URL: &str = "https://open.bigmodel.cn/api/biz/tokenAccounts/list/my";
#[cfg(test)]
const QUOTA_URL: &str = "https://open.bigmodel.cn/api/monitor/usage/quota/limit";
const PARSER: &str = "glm-quota-v3";

enum Probe<T> {
    Ready(T),
    Unauthorized,
    NoPlan(String),
    Schema,
    Http(u16),
    Transport(ProviderError),
}

struct Collected {
    balances: Vec<MonetaryBalance>,
    windows: Vec<QuotaWindow>,
    plan: Option<PlanInfo>,
    notes: Vec<String>,
    success: bool,
    unauthorized: bool,
    schema: bool,
    http_status: Option<u16>,
}

pub fn fetch(
    transport: &dyn HttpTransport,
    standard_key: Option<(GlmRegion, &str)>,
    coding_key: Option<(GlmRegion, &str)>,
) -> FetchOutcome {
    if standard_key.is_none() && coding_key.is_none() {
        return crate::quota::providers::common_not_configured(ProviderId::Glm);
    }
    let mut collected = Collected {
        balances: Vec::new(),
        windows: Vec::new(),
        plan: None,
        notes: Vec::new(),
        success: false,
        unauthorized: false,
        schema: false,
        http_status: None,
    };
    if let Some((region, key)) = standard_key {
        match get_json(
            transport,
            &format!("{}{ACCOUNT_PATH}", region.origin()),
            key,
        ) {
            Probe::Ready(body) => match parse_wallet(&body, region) {
                Some(balance) => {
                    collected.balances.push(balance);
                    collected.success = true;
                }
                None => collected.schema = true,
            },
            other => absorb(&mut collected, other, "普通 API"),
        }
        match get_json(transport, &format!("{}{PACKS_PATH}", region.origin()), key) {
            Probe::Ready(body) => match parse_token_packs(&body) {
                Ok(windows) => {
                    if !windows.is_empty() {
                        collected.windows.extend(windows);
                    }
                    collected.success = true;
                }
                Err(error) if error.code == "SCHEMA_CHANGED" => collected.schema = true,
                Err(error) => collected.notes.push(error.message),
            },
            other => absorb(&mut collected, other, "资源包"),
        }
    }
    let quota_key = coding_key.or(standard_key);
    let quota_label = if coding_key.is_some() {
        "Coding Plan"
    } else {
        "普通 API 的 Coding Plan"
    };
    if let Some((region, key)) = quota_key {
        match get_json(transport, &format!("{}{QUOTA_PATH}", region.origin()), key) {
            Probe::Ready(body) => match parse_quota(&body) {
                Ok(parsed) => {
                    if parsed.plan.is_some() {
                        collected.plan = parsed.plan;
                    }
                    collected.windows.extend(parsed.windows);
                    collected.success = true;
                }
                Err(error) if error.code == "NO_CODING_PLAN" => collected.notes.push(error.message),
                Err(error) if error.code == "SCHEMA_CHANGED" => collected.schema = true,
                Err(error) => collected.notes.push(error.message),
            },
            Probe::NoPlan(message) => collected.notes.push(message),
            other => absorb(&mut collected, other, quota_label),
        }
    }
    finish(collected)
}

fn finish(collected: Collected) -> FetchOutcome {
    if collected.success {
        let mut outcome = ok_outcome(
            ProviderId::Glm,
            SnapshotSource::OfficialApi,
            collected.balances,
            collected.windows,
            collected.plan,
            PARSER,
        );
        if !collected.notes.is_empty() {
            outcome.snapshot.debug_note = Some(collected.notes.join("；"));
        }
        return outcome;
    }
    if collected.schema && !collected.unauthorized && collected.http_status.is_none() {
        return fail_outcome(
            ProviderId::Glm,
            SnapshotSource::OfficialApi,
            ProviderStatus::Error,
            "SCHEMA_CHANGED",
            "GLM 额度响应无法识别，已暂停自动刷新",
            false,
            Some(200),
            None,
            true,
            false,
            None,
        );
    }
    if collected.unauthorized && collected.http_status.is_none() {
        return fail_outcome(
            ProviderId::Glm,
            SnapshotSource::OfficialApi,
            ProviderStatus::Unauthorized,
            "UNAUTHORIZED",
            "GLM 认证失败",
            false,
            Some(401),
            None,
            false,
            false,
            joined(&collected.notes),
        );
    }
    if collected
        .notes
        .iter()
        .any(|note| note.contains("coding plan") || note.contains("Coding Plan"))
    {
        return fail_outcome(
            ProviderId::Glm,
            SnapshotSource::OfficialApi,
            ProviderStatus::Warning,
            "NO_CODING_PLAN",
            collected.notes.join("；"),
            false,
            Some(200),
            None,
            false,
            false,
            None,
        );
    }
    if let Some(status) = collected.http_status {
        if status == 599 {
            return fail_outcome(
                ProviderId::Glm,
                SnapshotSource::OfficialApi,
                ProviderStatus::Error,
                "NETWORK",
                if collected.notes.is_empty() {
                    "GLM 网络请求失败".to_string()
                } else {
                    collected.notes.join("；")
                },
                true,
                None,
                None,
                false,
                false,
                None,
            );
        }
        return http_failure(
            ProviderId::Glm,
            SnapshotSource::OfficialApi,
            status,
            None,
            "",
        );
    }
    fail_outcome(
        ProviderId::Glm,
        SnapshotSource::OfficialApi,
        ProviderStatus::Warning,
        "NO_DATA",
        if collected.notes.is_empty() {
            "GLM 没有返回可用的钱包、资源包或 Coding Plan".to_string()
        } else {
            collected.notes.join("；")
        },
        false,
        None,
        None,
        false,
        false,
        None,
    )
}

fn joined(notes: &[String]) -> Option<String> {
    if notes.is_empty() {
        None
    } else {
        Some(notes.join("；"))
    }
}

fn absorb<T>(collected: &mut Collected, probe: Probe<T>, label: &str) {
    match probe {
        Probe::Ready(_) => {}
        Probe::Unauthorized => {
            collected.unauthorized = true;
            collected.notes.push(format!("{label} Key 认证失败"));
        }
        Probe::NoPlan(message) => collected.notes.push(message),
        Probe::Schema => collected.schema = true,
        Probe::Http(status) => {
            if collected.http_status.is_none() {
                collected.http_status = Some(status);
            }
            collected
                .notes
                .push(format!("{label} 请求失败（HTTP {status}）"));
        }
        Probe::Transport(error) => {
            collected.notes.push(format!("{label} {}", error.message));
            if collected.http_status.is_none() {
                collected.http_status = Some(599);
            }
        }
    }
}

fn get_json(transport: &dyn HttpTransport, url: &str, api_key: &str) -> Probe<String> {
    match transport.get(&request(url, api_key)) {
        Ok(response) => classify_response(response),
        Err(error) => Probe::Transport(error),
    }
}

fn request(url: &str, api_key: &str) -> HttpRequest {
    HttpRequest {
        url: url.to_string(),
        headers: vec![
            ("Authorization".to_string(), api_key.to_string()),
            ("Accept".to_string(), "application/json".to_string()),
        ],
    }
}

fn classify_response(response: HttpResponse) -> Probe<String> {
    match response.status {
        401 | 403 => Probe::Unauthorized,
        200..=299 => match body_business_error(&response.body) {
            Some(error) if error.code == "NO_CODING_PLAN" => Probe::NoPlan(error.message),
            Some(error) if error.code == "UNAUTHORIZED" => Probe::Unauthorized,
            Some(_) => Probe::Schema,
            None => Probe::Ready(response.body),
        },
        status => Probe::Http(status),
    }
}

fn body_business_error(body: &str) -> Option<ProviderError> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    business_error(&value)
}

#[derive(Debug)]
pub(super) struct ParsedQuota {
    plan: Option<PlanInfo>,
    windows: Vec<QuotaWindow>,
}

pub fn parse_quota(body: &str) -> Result<ParsedQuota, ProviderError> {
    let value: serde_json::Value = serde_json::from_str(body).map_err(|_| schema())?;
    if let Some(error) = business_error(&value) {
        return Err(error);
    }
    let data = value
        .get("data")
        .filter(|item| item.is_object())
        .unwrap_or(&value);
    let level = data
        .get("level")
        .and_then(|item| item.as_str())
        .map(str::to_string);
    if let Some(limits) = data.get("limits").and_then(|item| item.as_array()) {
        let windows = limits.iter().filter_map(limit_window).collect::<Vec<_>>();
        return Ok(ParsedQuota {
            plan: level.map(|name| PlanInfo {
                name: Some(name.clone()),
                tier: Some(name),
            }),
            windows,
        });
    }
    let mut windows = Vec::new();
    push_legacy(
        &mut windows,
        data,
        "fiveHourPercent",
        "tokens-5h",
        "5 小时",
        Some(300),
    );
    push_legacy(
        &mut windows,
        data,
        "weeklyPercent",
        "weekly",
        "每周",
        Some(10080),
    );
    push_legacy(&mut windows, data, "monthlyMCPUsage", "mcp", "MCP", None);
    if windows.is_empty() && level.is_none() {
        return Err(schema());
    }
    Ok(ParsedQuota {
        plan: level.map(|name| PlanInfo {
            name: Some(name.clone()),
            tier: Some(name),
        }),
        windows,
    })
}

fn push_legacy(
    windows: &mut Vec<QuotaWindow>,
    data: &serde_json::Value,
    field: &str,
    id: &str,
    label: &str,
    minutes: Option<u64>,
) {
    let Some(used) = data.get(field).and_then(number_of) else {
        return;
    };
    windows.push(percent_window(id, label, used, minutes, None));
}

fn limit_window(item: &serde_json::Value) -> Option<QuotaWindow> {
    let kind = item
        .get("type")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    let unit = item.get("unit").and_then(|value| value.as_u64());
    let number = item.get("number").and_then(|value| value.as_u64());
    let used = item
        .get("percentage")
        .and_then(number_of)
        .or_else(|| ratio_percent(item));
    let used = used?;
    let reset = item
        .get("nextResetTime")
        .and_then(number_of)
        .and_then(unix_millis_to_stamp);
    let (id, label, minutes) = match (kind, unit, number) {
        ("TOKENS_LIMIT" | "CREDIT_LIMIT", Some(3), Some(5)) => {
            ("tokens-5h".to_string(), "5 小时".to_string(), Some(300))
        }
        ("TOKENS_LIMIT" | "CREDIT_LIMIT", Some(6), Some(1)) => {
            ("weekly".to_string(), "每周".to_string(), Some(10080))
        }
        ("TIME_LIMIT", _, _) => ("mcp".to_string(), "MCP".to_string(), None),
        _ => {
            let id = format!("limit-{kind}-{}-{}", unit.unwrap_or(0), number.unwrap_or(0));
            let label = duration_label(minutes_from_unit(unit, number));
            (id, label, minutes_from_unit(unit, number))
        }
    };
    Some(percent_window(&id, &label, used, minutes, reset))
}

fn minutes_from_unit(unit: Option<u64>, number: Option<u64>) -> Option<u64> {
    let number = number?;
    match unit? {
        3 => Some(number.saturating_mul(60)),
        6 => Some(number.saturating_mul(7 * 24 * 60)),
        _ => None,
    }
}

fn ratio_percent(item: &serde_json::Value) -> Option<f64> {
    let current = item.get("currentValue").and_then(number_of)?;
    let usage = item.get("usage").and_then(number_of)?;
    if usage <= 0.0 {
        return None;
    }
    Some((current / usage) * 100.0)
}

fn percent_window(
    id: &str,
    label: &str,
    used_percent: f64,
    minutes: Option<u64>,
    reset_at: Option<String>,
) -> QuotaWindow {
    let used_percent = used_percent.clamp(0.0, 100.0);
    QuotaWindow {
        id: id.to_string(),
        label: label.to_string(),
        used_percent: Some(used_percent),
        remaining_percent: Some((100.0 - used_percent).clamp(0.0, 100.0)),
        used: None,
        limit: None,
        window_minutes: minutes,
        reset_at,
        unit: None,
    }
}

fn parse_wallet(body: &str, region: GlmRegion) -> Option<MonetaryBalance> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    if business_error(&value).is_some() {
        return None;
    }
    let data = value
        .get("data")
        .filter(|item| item.is_object())
        .unwrap_or(&value);
    let available = data
        .get("availableBalance")
        .and_then(number_of)
        .or_else(|| data.get("available_balance").and_then(number_of))
        .or_else(|| data.get("balance").and_then(number_of))
        .or_else(|| data.get("total_balance").and_then(number_of));
    let available = available?;
    let currency = data
        .get("currency")
        .and_then(|item| item.as_str())
        .filter(|item| !item.trim().is_empty())
        .unwrap_or(match region {
            GlmRegion::Cn => "CNY",
            GlmRegion::Global => "USD",
        });
    let granted = data
        .get("giveAmount")
        .and_then(number_of)
        .or_else(|| data.get("grantedBalance").and_then(number_of));
    // 2026-10-22 用真实响应校准：rechargeAmount 是「累计充值」，不是现金余额
    // （真实账户：availableBalance=6.16242796、rechargeAmount=10、giveAmount=0）。
    // 现金口径：cashBalance/cash_balance 优先（旧钱包形状）；否则 可用余额 − 赠送金额；
    // 没有 giveAmount 时退回 balance 口径。禁止再把 rechargeAmount 当现金。
    let cash = data
        .get("cashBalance")
        .and_then(number_of)
        .or_else(|| data.get("cash_balance").and_then(number_of))
        .or_else(|| match granted {
            Some(granted) => Some((available - granted).max(0.0)),
            None => data.get("balance").and_then(number_of).or(Some(available)),
        });
    Some(MonetaryBalance {
        currency: currency.to_string(),
        available: Some(available),
        cash,
        granted,
        voucher: None,
        kind: None,
    })
}

pub fn parse_token_packs(body: &str) -> Result<Vec<QuotaWindow>, ProviderError> {
    let value: serde_json::Value = serde_json::from_str(body).map_err(|_| schema())?;
    if let Some(error) = business_error(&value) {
        return Err(error);
    }
    let rows = value
        .get("rows")
        .and_then(|item| item.as_array())
        .or_else(|| value.pointer("/data/rows").and_then(|item| item.as_array()))
        .or_else(|| value.get("data").and_then(|item| item.as_array()));
    let Some(rows) = rows else {
        return Err(schema());
    };
    let mut windows = Vec::new();
    for row in rows {
        if !row_is_active(row) {
            continue;
        }
        if let Some(window) = pack_window(row) {
            windows.push(window);
        }
    }
    Ok(windows)
}

fn row_is_active(row: &serde_json::Value) -> bool {
    let display = row
        .get("displayStatus")
        .and_then(|item| item.as_str())
        .unwrap_or("");
    let status = row
        .get("status")
        .and_then(|item| item.as_str())
        .unwrap_or("");
    let dead = |text: &str| {
        let lower = text.to_ascii_lowercase();
        lower.contains("expir")
            || lower.contains("invalid")
            || lower.contains("disable")
            || lower.contains("used_up")
            || lower.contains("used-up")
            || text.contains("失效")
            || text.contains("过期")
            || text.contains("已用完")
    };
    if dead(display) || dead(status) {
        return false;
    }
    display.eq_ignore_ascii_case("ACTIVE") || status.eq_ignore_ascii_case("EFFECTIVE")
}

fn pack_window(row: &serde_json::Value) -> Option<QuotaWindow> {
    let model = row
        .get("suitableModel")
        .and_then(|item| item.as_str())
        .unwrap_or("");
    let package = row
        .get("resourcePackageName")
        .and_then(|item| item.as_str())
        .unwrap_or("");
    let consume = row
        .get("consumeType")
        .and_then(|item| item.as_str())
        .unwrap_or("");
    // 2026-10-22 校准：label 用资源包真名（resourcePackageName），回退模型名、
    // 再回退「资源包」；模型名不再是 label，也不再拼「 次数」（真名已含次数）。
    let label = if !package.trim().is_empty() {
        package.trim().to_string()
    } else if !model.trim().is_empty() {
        model.trim().to_string()
    } else {
        "资源包".to_string()
    };
    // 2026-10-22 用真实响应校准字段语义：
    // tokensMagnitude = 资源包总量（tokens 包为 token 数，TIMES 包为次数）；
    // tokenBalance = 剩余量（含冻结）；availableBalance = 可用量（= tokenBalance - frozenBalance）。
    // 旧实现把 tokenBalance 当总量、availableBalance 当剩余再乘 tokensMagnitude，
    // 导致恒为"已用 0 / 剩 100%"且限额放大成天文数字。
    let limit = row
        .get("tokensMagnitude")
        .and_then(number_of)
        .filter(|value| *value > 0.0);
    let remaining = row
        .get("availableBalance")
        .and_then(number_of)
        .or_else(|| row.get("tokenBalance").and_then(number_of));
    let used = match (remaining, limit) {
        (Some(remaining), Some(limit)) => Some((limit - remaining).max(0.0)),
        _ => None,
    };
    let remaining_percent = match (remaining, limit) {
        (Some(remaining), Some(limit)) if limit > 0.0 => {
            Some((remaining / limit * 100.0).clamp(0.0, 100.0))
        }
        _ => None,
    };
    let used_percent = remaining_percent.map(|value| (100.0 - value).clamp(0.0, 100.0));
    Some(QuotaWindow {
        id: pack_id(row, &label, model, consume),
        label,
        used_percent,
        remaining_percent,
        used,
        limit,
        window_minutes: None,
        reset_at: row.get("expirationTime").and_then(expiration_stamp),
        // 显式单位取代前端「label 含『次』」启发式；百分比型窗口一律 None。
        unit: consume_unit(consume),
    })
}

/// consumeType -> 计量单位（大小写不敏感）：TIMES=按次、TOKENS=按量，
/// 其他/缺失不猜（None），界面按「数量」展示。
fn consume_unit(consume: &str) -> Option<String> {
    let consume = consume.trim();
    if consume.eq_ignore_ascii_case("TIMES") {
        Some("times".to_string())
    } else if consume.eq_ignore_ascii_case("TOKENS") {
        Some("tokens".to_string())
    } else {
        None
    }
}

/// 资源包窗口 id 必须跨刷新稳定：优先用行 id（数字，稳定），
/// 缺失时对「包名|模型|到期|消费类型」做稳定哈希。
/// 禁止把行下标或模型 slug 编进 id —— 那正是历史里 pack-0/pack-4/pack-5/pack-7
/// 幽灵重复（同一资源包每次刷新换 id、历史被拆成多条）的根因。
fn pack_id(row: &serde_json::Value, label: &str, model: &str, consume: &str) -> String {
    if let Some(id) = row_id(row) {
        return format!("pack-{id}");
    }
    let expiry = ["expirationTime", "packageExpirationTime"]
        .iter()
        .find_map(|field| row.get(*field).map(expiry_key))
        .unwrap_or_default();
    let key = format!("{label}|{model}|{expiry}|{consume}");
    format!("pack-{:016x}", stable_hash(&key))
}

fn row_id(row: &serde_json::Value) -> Option<String> {
    let value = row.get("id")?;
    if let Some(number) = value.as_i64() {
        return Some(number.to_string());
    }
    if let Some(number) = value.as_u64() {
        return Some(number.to_string());
    }
    let text = value.as_str()?.trim();
    if text.is_empty() {
        None
    } else {
        Some(text.to_string())
    }
}

fn expiry_key(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(text) => text.trim().to_string(),
        _ => number_of(value)
            .map(|number| format!("{number:.0}"))
            .unwrap_or_default(),
    }
}

/// FNV-1a 64：不依赖 std 的 DefaultHasher（其输出跨 Rust 版本不保证稳定）。
fn stable_hash(text: &str) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for byte in text.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

fn expiration_stamp(value: &serde_json::Value) -> Option<String> {
    if let Some(number) = number_of(value) {
        if number > 1_000_000_000_000.0 {
            return unix_millis_to_stamp(number);
        }
        if number > 1_000_000_000.0 {
            return unix_seconds_to_stamp(number);
        }
    }
    let text = value.as_str()?.trim();
    if text.is_empty() {
        return None;
    }
    if let Ok(date) = chrono::NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M:%S") {
        return Some(
            date.and_utc()
                .to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        );
    }
    Some(text.to_string())
}

fn schema() -> ProviderError {
    ProviderError {
        code: "SCHEMA_CHANGED".to_string(),
        message: "GLM 额度响应无法识别，已暂停自动刷新".to_string(),
        retryable: false,
    }
}

fn business_error(value: &serde_json::Value) -> Option<ProviderError> {
    let success = value.get("success").and_then(|item| item.as_bool());
    let code = value.get("code").and_then(|item| item.as_i64());
    let failed = success == Some(false) || code.is_some_and(|code| !(code == 0 || code == 200));
    if !failed
        || value
            .get("data")
            .and_then(|item| item.get("limits"))
            .is_some()
        || value.get("rows").is_some()
    {
        return None;
    }
    let message = value
        .get("msg")
        .or_else(|| value.get("message"))
        .and_then(|item| item.as_str())
        .unwrap_or("GLM 额度接口返回错误");
    let lower = message.to_ascii_lowercase();
    if matches!(code, Some(401 | 403 | 1001))
        || lower.contains("unauthorized")
        || lower.contains("invalid api")
    {
        return Some(ProviderError {
            code: "UNAUTHORIZED".to_string(),
            message: "GLM 认证失败".to_string(),
            retryable: false,
        });
    }
    if lower.contains("coding plan") || message.contains("不存在") {
        return Some(ProviderError {
            code: "NO_CODING_PLAN".to_string(),
            message: "当前 Key 没有 Coding Plan".to_string(),
            retryable: false,
        });
    }
    Some(ProviderError {
        code: "PROVIDER_REJECTED".to_string(),
        message: "GLM 额度接口返回错误".into(),
        retryable: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn quota_requests_use_each_key_only_with_its_region() {
        struct Recorder(Mutex<Vec<(String, String)>>);
        impl HttpTransport for Recorder {
            fn get(&self, request: &HttpRequest) -> Result<HttpResponse, ProviderError> {
                self.0
                    .lock()
                    .unwrap()
                    .push((request.url.clone(), request.headers[0].1.clone()));
                Ok(HttpResponse {
                    status: 401,
                    body: String::new(),
                    retry_after_secs: None,
                })
            }
        }
        let recorder = Recorder(Mutex::new(Vec::new()));
        fetch(
            &recorder,
            Some((GlmRegion::Global, "standard")),
            Some((GlmRegion::Cn, "coding")),
        );
        assert_eq!(
            recorder.0.into_inner().unwrap(),
            vec![
                (format!("https://api.z.ai{ACCOUNT_PATH}"), "standard".into()),
                (format!("https://api.z.ai{PACKS_PATH}"), "standard".into()),
                (QUOTA_URL.into(), "coding".into()),
            ]
        );
    }

    struct Route {
        calls: Mutex<Vec<(String, String)>>,
        account_status: u16,
        account_body: String,
        packs_status: u16,
        packs_body: String,
        quota_status: u16,
        quota_body: String,
        quota_by_key: Mutex<Vec<(String, u16, String)>>,
    }

    impl HttpTransport for Route {
        fn get(&self, request: &HttpRequest) -> Result<HttpResponse, ProviderError> {
            let auth = request
                .headers
                .iter()
                .find(|(name, _)| name.eq_ignore_ascii_case("authorization"))
                .map(|(_, value)| value.clone())
                .unwrap_or_default();
            self.calls
                .lock()
                .expect("lock")
                .push((request.url.clone(), auth.clone()));
            let (status, body) = if request.url == ACCOUNT_URL {
                (self.account_status, self.account_body.clone())
            } else if request.url == PACKS_URL {
                (self.packs_status, self.packs_body.clone())
            } else if request.url == QUOTA_URL {
                if let Some((_, status, body)) = self
                    .quota_by_key
                    .lock()
                    .expect("lock")
                    .iter()
                    .find(|(key, _, _)| key == &auth)
                {
                    (*status, body.clone())
                } else {
                    (self.quota_status, self.quota_body.clone())
                }
            } else {
                (404, String::new())
            };
            Ok(HttpResponse {
                status,
                body,
                retry_after_secs: None,
            })
        }
    }

    fn route() -> Route {
        Route {
            calls: Mutex::new(Vec::new()),
            account_status: 200,
            account_body: include_str!("../fixtures/glm/account_report_v1.json").to_string(),
            packs_status: 200,
            packs_body: include_str!("../fixtures/glm/token_packs_v1.json").to_string(),
            quota_status: 200,
            quota_body: r#"{"code":500,"msg":"当前用户不存在coding plan","success":false}"#
                .to_string(),
            quota_by_key: Mutex::new(Vec::new()),
        }
    }

    #[test]
    fn maps_token_credit_and_mcp_windows_without_requiring_all() {
        let body = include_str!("../fixtures/glm/coding_plan_v1.json");
        let parsed = parse_quota(body).expect("parse");
        assert_eq!(
            parsed
                .plan
                .as_ref()
                .and_then(|plan| plan.tier.clone())
                .as_deref(),
            Some("max")
        );
        assert_eq!(parsed.windows.len(), 3);
        // 百分比型额度窗口没有计量单位（前端据此按 % 展示）。
        assert!(parsed.windows.iter().all(|window| window.unit.is_none()));
        let weekly = parsed
            .windows
            .iter()
            .find(|window| window.id == "weekly")
            .expect("weekly");
        assert_eq!(weekly.remaining_percent, Some(80.0));
        assert_eq!(weekly.window_minutes, Some(10080));
        assert!(weekly.reset_at.is_some());
        let five = parsed
            .windows
            .iter()
            .find(|window| window.id == "tokens-5h")
            .expect("5h");
        assert_eq!(five.remaining_percent, Some(0.0));
        let missing =
            parse_quota(r#"{"data":{"level":"pro","limits":[]}}"#).expect("empty limits are valid");
        assert!(missing.windows.is_empty());
    }

    #[test]
    fn wallet_uses_cash_balance_or_available_minus_granted_never_recharge_amount() {
        let parse_wallet = |body| super::parse_wallet(body, GlmRegion::Cn);
        assert!(parse_wallet(r#"{"code":404}"#).is_none());
        // 旧钱包形状：cashBalance 优先。
        let legacy = parse_wallet(include_str!("../fixtures/glm/wallet_v1.json")).expect("wallet");
        assert_eq!(legacy.available, Some(36.5));
        assert_eq!(legacy.cash, Some(30.0));
        assert_eq!(legacy.currency, "CNY");
        // 真实账户报表形状：rechargeAmount=10 是累计充值，不是现金余额；
        // 现金 = availableBalance - giveAmount = 6.16242796。
        let report =
            parse_wallet(include_str!("../fixtures/glm/account_report_v1.json")).expect("report");
        assert_eq!(report.available, Some(6.16242796));
        assert_eq!(report.cash, Some(6.16242796));
        assert_ne!(report.cash, Some(10.0));
        assert_eq!(report.granted, Some(0.0));
        assert_eq!(report.currency, "CNY");
        let stored = serde_json::to_string(&report).expect("json");
        assert!(!stored.contains("cust-do-not-store"));
        assert!(!stored.contains("rechargeAmount"));
        // 只有 rechargeAmount 时绝不能拿它当现金：退回 balance 口径。
        let recharge_only =
            parse_wallet(r#"{"data":{"balance":7.5,"rechargeAmount":10.0}}"#).expect("wallet");
        assert_eq!(recharge_only.cash, Some(7.5));
        // 有赠送金额时现金 = 可用 - 赠送。
        let with_grant =
            parse_wallet(r#"{"data":{"availableBalance":12.0,"giveAmount":2.0}}"#).expect("wallet");
        assert_eq!(with_grant.available, Some(12.0));
        assert_eq!(with_grant.cash, Some(10.0));
        assert_eq!(with_grant.granted, Some(2.0));
    }

    #[test]
    fn wallet_uses_region_currency_when_the_response_omits_it() {
        let wallet = parse_wallet(r#"{"data":{"balance":7.5}}"#, GlmRegion::Global).unwrap();
        assert_eq!(wallet.currency, "USD");
        let wallet = parse_wallet(r#"{"data":{"balance":7.5,"currency":"USD"}}"#, GlmRegion::Cn).unwrap();
        assert_eq!(wallet.currency, "USD");
    }

    #[test]
    fn token_packs_use_stable_row_ids_and_real_package_names() {
        let packs =
            parse_token_packs(include_str!("../fixtures/glm/token_packs_v1.json")).expect("packs");
        // 8 行里只有 3 行 active（EXPIRED/USED_UP 全部丢弃）。
        assert_eq!(packs.len(), 3);
        assert_eq!(
            packs
                .iter()
                .map(|window| window.id.as_str())
                .collect::<Vec<_>>(),
            ["pack-43891215", "pack-43564799", "pack-43564802"]
        );
        // label 是 resourcePackageName，不再用模型名，也不再拼「 次数」。
        assert_eq!(
            packs
                .iter()
                .map(|window| window.label.as_str())
                .collect::<Vec<_>>(),
            [
                "【企微专享】500万GLM-5.3-FlashX资源包",
                "100次搜索资源包",
                "20次图片/视频生成资源包"
            ]
        );
        assert!(packs.iter().all(|window| !window.label.ends_with(" 次数")));
        // 显式单位：500 万包按量、两个赠送包按次；单位不再埋进 label。
        assert_eq!(packs[0].unit.as_deref(), Some("tokens"));
        assert_eq!(packs[1].unit.as_deref(), Some("times"));
        assert_eq!(packs[2].unit.as_deref(), Some("times"));
        assert!(!packs
            .iter()
            .any(|window| window.id == "pack-40000101" || window.label.contains("glm-old")));
        // 500 万 token 包：used = tokensMagnitude - availableBalance。
        let tokens = &packs[0];
        assert_eq!(tokens.limit, Some(5_000_000.0));
        assert_eq!(tokens.used, Some(1_791_852.0));
        assert!(
            (tokens.remaining_percent.expect("percent") - 64.16296).abs() < 1e-6,
            "remaining percent {}",
            tokens.remaining_percent.unwrap()
        );
        assert!(tokens.reset_at.is_some());
        // 次数包使用次数而非 token 数，且都还没用。
        for times in &packs[1..] {
            assert_eq!(times.used, Some(0.0));
            assert_eq!(times.remaining_percent, Some(100.0));
        }
        assert_eq!(packs[1].limit, Some(100.0));
        assert_eq!(packs[2].limit, Some(20.0));
        // 序列化结果不得含敏感字段/占位值。
        let stored = serde_json::to_string(&packs).expect("json");
        for leaked in [
            "tokenNo",
            "customerId",
            "token-no-secret",
            "cust-do-not-store",
        ] {
            assert!(!stored.contains(leaked), "leaked {leaked}");
        }
    }

    #[test]
    fn pack_ids_stay_stable_without_row_id_and_ignore_row_order() {
        let first_body = r#"{"code":200,"rows":[
            {"resourcePackageName":"A包","suitableModel":"model-a","consumeType":"TOKENS","tokensMagnitude":1000,"availableBalance":500,"displayStatus":"ACTIVE","status":"EFFECTIVE","expirationTime":"2027-01-01T00:00:00","tokenNo":"token-no-secret","customerId":"cust-do-not-store"},
            {"resourcePackageName":"B包","suitableModel":"model-b","consumeType":"TIMES","tokensMagnitude":10,"availableBalance":10,"displayStatus":"ACTIVE","status":"EFFECTIVE","expirationTime":"2027-02-01T00:00:00"}
        ]}"#;
        let swapped_body = r#"{"code":200,"rows":[
            {"resourcePackageName":"B包","suitableModel":"model-b","consumeType":"TIMES","tokensMagnitude":10,"availableBalance":10,"displayStatus":"ACTIVE","status":"EFFECTIVE","expirationTime":"2027-02-01T00:00:00"},
            {"resourcePackageName":"A包","suitableModel":"model-a","consumeType":"TOKENS","tokensMagnitude":1000,"availableBalance":500,"displayStatus":"ACTIVE","status":"EFFECTIVE","expirationTime":"2027-01-01T00:00:00"}
        ]}"#;
        let first = parse_token_packs(first_body).expect("packs");
        let swapped = parse_token_packs(swapped_body).expect("packs");
        assert_eq!(first.len(), 2);
        let id_of = |packs: &[QuotaWindow], label: &str| {
            packs
                .iter()
                .find(|window| window.label == label)
                .expect("label")
                .id
                .clone()
        };
        // 同一资源包换个数组位置仍是同一个 id（历史不再被拆成多条）。
        assert_eq!(id_of(&first, "A包"), id_of(&swapped, "A包"));
        assert_eq!(id_of(&first, "B包"), id_of(&swapped, "B包"));
        assert_ne!(id_of(&first, "A包"), id_of(&first, "B包"));
        // 重复解析同一响应的 id 完全一致；id 里没有行下标。
        let again = parse_token_packs(first_body).expect("packs");
        assert_eq!(
            first
                .iter()
                .map(|window| window.id.clone())
                .collect::<Vec<_>>(),
            again
                .iter()
                .map(|window| window.id.clone())
                .collect::<Vec<_>>()
        );
        for window in &first {
            assert!(window.id.starts_with("pack-"));
        }
        // 行 id 为字符串时同样稳定。
        let with_row_id = parse_token_packs(
            r#"{"rows":[{"id":"A-1","resourcePackageName":"A包","tokensMagnitude":1000,"availableBalance":500,"displayStatus":"ACTIVE","status":"EFFECTIVE"}]}"#,
        )
        .expect("packs");
        assert_eq!(with_row_id[0].id, "pack-A-1");
    }

    #[test]
    fn pack_unit_comes_from_consume_type_case_insensitively() {
        let rows = r#"{"rows":[
            {"id":1,"consumeType":"TOKENS","tokensMagnitude":100,"availableBalance":50,"displayStatus":"ACTIVE","status":"EFFECTIVE"},
            {"id":2,"consumeType":"times","tokensMagnitude":10,"availableBalance":5,"displayStatus":"ACTIVE","status":"EFFECTIVE"},
            {"id":3,"consumeType":"CREDITS","tokensMagnitude":10,"availableBalance":5,"displayStatus":"ACTIVE","status":"EFFECTIVE"},
            {"id":4,"tokensMagnitude":10,"availableBalance":5,"displayStatus":"ACTIVE","status":"EFFECTIVE"}
        ]}"#;
        let packs = parse_token_packs(rows).expect("packs");
        assert_eq!(packs[0].unit.as_deref(), Some("tokens"));
        assert_eq!(packs[1].unit.as_deref(), Some("times"));
        // 未知/缺失单位不猜，也不拼进 label。
        assert_eq!(packs[2].unit, None);
        assert_eq!(packs[3].unit, None);
        for window in &packs {
            assert!(!window.label.contains("tokens") && !window.label.contains("times"));
        }
    }

    #[test]
    fn old_snapshot_without_unit_deserializes_to_none() {
        let old: QuotaWindow = serde_json::from_str(
            r#"{"id":"pack-0-glm-5-3-flash","label":"glm-5.3-flashx","usedPercent":14.5,"remainingPercent":85.5,"used":727184.0,"limit":5000000.0,"windowMinutes":null,"resetAt":null}"#,
        )
        .expect("old payload without unit");
        assert_eq!(old.unit, None);
        assert_eq!(old.remaining_percent, Some(85.5));
        assert_eq!(old.used, Some(727184.0));
        // 没有单位时序列化不产生 unit 键（旧快照 round-trip 不变形）。
        let stored = serde_json::to_string(&old).expect("json");
        assert!(!stored.contains("\"unit\""));
        // 新快照 payload 可以反序列化出单位。
        let current: QuotaWindow =
            serde_json::from_str(r#"{"id":"pack-1","label":"包","unit":"times"}"#)
                .expect("new payload with unit");
        assert_eq!(current.unit.as_deref(), Some("times"));
        assert_eq!(current.id, "pack-1");
        // 整条旧快照 payload（data.db 里的历史行）同样可反序列化，缺 unit 即 None。
        let snapshot: crate::quota::model::ProviderSnapshot = serde_json::from_str(
            r#"{"provider":"glm","displayName":"GLM","status":"ok","source":"official_api","monetaryBalances":[],"quotaWindows":[{"id":"pack-0-glm-5-3-flash","label":"glm-5.3-flashx","usedPercent":14.5},{"id":"pack-42","label":"资源包","unit":"times"}]}"#,
        )
        .expect("old snapshot payload");
        assert_eq!(snapshot.quota_windows[0].unit, None);
        assert_eq!(snapshot.quota_windows[1].unit.as_deref(), Some("times"));
    }

    #[test]
    fn pack_label_falls_back_to_model_then_package() {
        let rows = r#"{"rows":[
            {"suitableModel":"glm-5.3-flashx","tokensMagnitude":100,"availableBalance":50,"displayStatus":"ACTIVE","status":"EFFECTIVE"},
            {"tokensMagnitude":100,"availableBalance":50,"displayStatus":"ACTIVE","status":"EFFECTIVE"}
        ]}"#;
        let packs = parse_token_packs(rows).expect("packs");
        assert_eq!(packs[0].label, "glm-5.3-flashx");
        assert_eq!(packs[1].label, "资源包");
        assert!(packs.iter().all(|window| window.id.starts_with("pack-")));
    }

    #[test]
    fn missing_coding_plan_is_not_a_schema_change() {
        let error =
            parse_quota(r#"{"code":500,"msg":"当前用户不存在coding plan","success":false}"#)
                .expect_err("plan");
        assert_eq!(error.code, "NO_CODING_PLAN");
        assert!(!error.retryable);
        assert!(!error.message.contains("sk-"));
    }

    #[test]
    fn standard_key_keeps_wallet_when_coding_plan_is_absent() {
        let standard = "glm-standard-test-key";
        let transport = route();
        let outcome = fetch(&transport, Some((GlmRegion::Cn, standard)), None);
        assert_eq!(outcome.snapshot.status, ProviderStatus::Ok);
        assert!(!outcome.schema_error);
        assert_eq!(
            outcome.snapshot.monetary_balances[0].available,
            Some(6.16242796)
        );
        assert_eq!(outcome.snapshot.monetary_balances[0].cash, Some(6.16242796));
        assert_eq!(outcome.snapshot.monetary_balances[0].granted, Some(0.0));
        assert_eq!(
            outcome
                .snapshot
                .quota_windows
                .iter()
                .map(|window| window.id.as_str())
                .collect::<Vec<_>>(),
            ["pack-43891215", "pack-43564799", "pack-43564802"]
        );
        assert!(outcome
            .snapshot
            .debug_note
            .as_deref()
            .unwrap_or("")
            .contains("Coding Plan"));
        let calls = transport.calls.lock().expect("lock");
        assert!(calls.iter().all(|(_, auth)| auth == standard));
        assert!(calls.iter().all(|(_, auth)| !auth.starts_with("Bearer ")));
        let stored = serde_json::to_string(&outcome.snapshot).expect("json");
        assert!(!stored.contains(standard));
        assert!(!stored.contains("cust-do-not-store"));
    }

    #[test]
    fn coding_key_is_independent_and_unauthorized_standard_key_does_not_wipe_it() {
        let standard = "glm-standard-test-key";
        let coding = "glm-coding-test-key";
        let mut transport = route();
        transport.account_status = 401;
        transport.packs_status = 401;
        transport.quota_by_key.lock().expect("lock").push((
            coding.to_string(),
            200,
            include_str!("../fixtures/glm/coding_plan_v1.json").to_string(),
        ));
        let outcome = fetch(
            &transport,
            Some((GlmRegion::Cn, standard)),
            Some((GlmRegion::Cn, coding)),
        );
        assert_eq!(outcome.snapshot.status, ProviderStatus::Ok);
        assert!(outcome.snapshot.monetary_balances.is_empty());
        assert!(outcome
            .snapshot
            .quota_windows
            .iter()
            .any(|window| window.id == "weekly"));
        assert!(outcome
            .snapshot
            .debug_note
            .as_deref()
            .unwrap_or("")
            .contains("普通 API"));
        let calls = transport.calls.lock().expect("lock");
        assert!(calls
            .iter()
            .any(|(url, auth)| url == QUOTA_URL && auth == coding));
        assert!(!calls
            .iter()
            .any(|(url, auth)| url == QUOTA_URL && auth == standard));
    }

    #[test]
    fn both_unauthorized_keys_stay_unauthorized() {
        let mut transport = route();
        transport.account_status = 401;
        transport.packs_status = 401;
        transport.quota_status = 401;
        let outcome = fetch(&transport, Some((GlmRegion::Cn, "bad-standard")), None);
        assert_eq!(outcome.snapshot.status, ProviderStatus::Unauthorized);
        assert!(!outcome.schema_error);
    }
}
