use super::common::{fail_outcome, from_transport_error, number_of, ok_outcome, FetchOutcome};
use super::http::{HttpRequest, HttpTransport};
use crate::quota::model::{
    MonetaryBalance, ProviderError, ProviderId, ProviderStatus, QuotaWindow, SnapshotSource,
};

pub const PARSER: &str = "qwen-balance-v3";

pub struct QwenSecrets<'a> {
    pub api_key: Option<&'a str>,
    pub access_key_id: Option<&'a str>,
    pub access_key_secret: Option<&'a str>,
}

enum KeyKind {
    None,
    Standard,
    PayAsYouGo,
    Token,
}

pub fn fetch(transport: &dyn HttpTransport, secrets: QwenSecrets<'_>) -> FetchOutcome {
    let api_key = secrets
        .api_key
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let access_id = secrets
        .access_key_id
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let access_secret = secrets
        .access_key_secret
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if api_key.is_none() && access_id.is_none() && access_secret.is_none() {
        return super::common_not_configured(ProviderId::Qwen);
    }
    let kind = api_key.map(classify_key).unwrap_or(KeyKind::None);
    if access_id.is_some() != access_secret.is_some() {
        return warning(
            "ACCOUNT_INCOMPLETE",
            "阿里云 AccessKey ID 和 Secret 需要成对保存。",
            None,
        );
    }

    let mut balances = Vec::new();
    let mut windows = Vec::new();
    let mut notes = Vec::new();
    if let (Some(id), Some(secret)) = (access_id, access_secret) {
        match query_account_balance(transport, id, secret) {
            Ok(balance) => balances.push(balance),
            Err(outcome) => {
                return *outcome;
            }
        }
        match query_packages(transport, id, secret) {
            Ok(found) => windows.extend(found),
            Err(message) => notes.push(message),
        }
    } else {
        match kind {
            KeyKind::Standard => notes.push(
                "已保存模型调用 Key。请在凭据管理配置同一阿里云账户的 AccessKey，查询余额及百炼资源包。"
                    .to_string(),
            ),
            KeyKind::PayAsYouGo => notes.push(
                "已保存按量付费 Key（sk-ws-）。请在凭据管理配置同一阿里云账户的 AccessKey，查询余额及百炼资源包。"
                    .to_string(),
            ),
            KeyKind::Token => notes.push(
                "这是 Token Plan 专属 Key（sk-sp-）。套餐 Credits 没有公开余额接口，账户现金余额需要另行保存阿里云 AccessKey。"
                    .to_string(),
            ),
            KeyKind::None => {
                notes.push("还没有保存阿里云 AccessKey，不能查询账户余额。".to_string())
            }
        }
    }

    if balances.is_empty() && windows.is_empty() {
        let message = if notes.is_empty() {
            "Qwen 暂时没有可显示的余额。".to_string()
        } else {
            notes.join(" ")
        };
        let code = match kind {
            KeyKind::Token => "TOKEN_PLAN_UNAVAILABLE",
            _ => "ACCOUNT_KEY_REQUIRED",
        };
        return warning(code, message, None);
    }

    if access_id.is_some() {
        match kind {
            KeyKind::Standard => {
                notes.push("账户余额来自阿里云费用中心。按量付费 Key 不参与这笔查询。".to_string())
            }
            KeyKind::PayAsYouGo => {
                notes.push("账户余额来自阿里云费用中心。按量付费 Key 不参与这笔查询。".to_string())
            }
            KeyKind::Token => notes.push(
                "账户余额来自阿里云费用中心。Token Plan 的 Credits 仍没有公开查询接口。"
                    .to_string(),
            ),
            KeyKind::None => notes.push("账户余额来自阿里云费用中心。".to_string()),
        }
    }

    let mut outcome = ok_outcome(
        ProviderId::Qwen,
        SnapshotSource::OfficialApi,
        balances,
        windows,
        None,
        PARSER,
    );
    let note = notes.join(" ");
    if !note.is_empty() {
        outcome.snapshot.debug_note = Some(note);
    }
    outcome
}

fn classify_key(key: &str) -> KeyKind {
    if key.starts_with("sk-sp-") {
        KeyKind::Token
    } else if key.starts_with("sk-ws-") {
        KeyKind::PayAsYouGo
    } else {
        KeyKind::Standard
    }
}

fn query_account_balance(
    transport: &dyn HttpTransport,
    access_key_id: &str,
    access_key_secret: &str,
) -> Result<crate::quota::model::MonetaryBalance, Box<FetchOutcome>> {
    let url = super::aliyun_rpc::account_balance_url(access_key_id, access_key_secret);
    let body = checked_get(transport, &url)?;
    parse_account_balance(&body).map_err(|error| Box::new(fail_from_provider(error, Some(200))))
}

fn query_packages(
    transport: &dyn HttpTransport,
    access_key_id: &str,
    access_key_secret: &str,
) -> Result<Vec<QuotaWindow>, String> {
    use super::aliyun_rpc::{resource_package_url, RESOURCE_PAGE_SIZE};
    let unavailable = "百炼资源包暂时查不到，请检查费用中心资源包查询权限。";
    let mut windows = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut scanned = 0;
    for page in 1..=6 {
        let url = resource_package_url(access_key_id, access_key_secret, page);
        let body = checked_get(transport, &url).map_err(|_| unavailable.to_string())?;
        let parsed = parse_packages(&body).map_err(|_| unavailable.to_string())?;
        scanned += parsed.count;
        windows.extend(
            parsed
                .windows
                .into_iter()
                .filter(|w| seen.insert(w.id.clone())),
        );
        if parsed
            .total
            .map_or(parsed.count < RESOURCE_PAGE_SIZE, |total| scanned >= total)
        {
            return Ok(windows);
        }
        if parsed.count == 0 {
            break;
        }
    }
    Err("百炼资源包分页未读取完整，请在百炼控制台查看。".to_string())
}

fn checked_get(transport: &dyn HttpTransport, url: &str) -> Result<String, Box<FetchOutcome>> {
    if let Err(error) = allow_host(url) {
        return Err(Box::new(from_transport_error(
            ProviderId::Qwen,
            SnapshotSource::OfficialApi,
            error,
        )));
    }
    let response = match transport.get(&HttpRequest {
        url: url.to_string(),
        headers: vec![("Accept".to_string(), "application/json".to_string())],
    }) {
        Ok(response) => response,
        Err(error) => {
            return Err(Box::new(from_transport_error(
                ProviderId::Qwen,
                SnapshotSource::OfficialApi,
                error,
            )))
        }
    };
    if !(200..300).contains(&response.status) {
        let mut failure = bss_http_failure(response.status, &response.body);
        failure.retry_after_secs = response.retry_after_secs;
        return Err(Box::new(failure));
    }
    Ok(response.body)
}

fn warning(code: &str, message: impl Into<String>, http: Option<u16>) -> FetchOutcome {
    fail_outcome(
        ProviderId::Qwen,
        SnapshotSource::OfficialApi,
        ProviderStatus::Warning,
        code,
        message,
        false,
        http,
        None,
        false,
        false,
        None,
    )
}

fn fail_from_provider(error: ProviderError, http: Option<u16>) -> FetchOutcome {
    let schema = error.code == "SCHEMA_CHANGED";
    let status = if matches!(
        error.code.as_str(),
        "UNAUTHORIZED" | "FORBIDDEN" | "ACCESS_KEY_NETWORK_DENIED"
    ) {
        ProviderStatus::Unauthorized
    } else {
        ProviderStatus::Error
    };
    fail_outcome(
        ProviderId::Qwen,
        SnapshotSource::OfficialApi,
        status,
        &error.code,
        error.message,
        error.retryable,
        http,
        None,
        schema,
        false,
        None,
    )
}

fn bss_http_failure(status: u16, body: &str) -> FetchOutcome {
    let parsed = serde_json::from_str::<serde_json::Value>(body).ok();
    let code_text = parsed
        .as_ref()
        .and_then(|value| value.get("Code"))
        .and_then(|value| value.as_str())
        .unwrap_or("");
    let lower = code_text.to_ascii_lowercase();
    if let Some(error) = bss_network_policy_error(&lower) {
        return fail_from_provider(error, Some(status));
    }
    let auth = status == 401
        || status == 403
        || lower.contains("accesskey")
        || lower.contains("signature")
        || lower.contains("forbidden")
        || lower.contains("notauthorized")
        || lower.contains("nopermission");
    fail_outcome(
        ProviderId::Qwen,
        SnapshotSource::OfficialApi,
        if auth {
            ProviderStatus::Unauthorized
        } else {
            ProviderStatus::Error
        },
        if auth { "UNAUTHORIZED" } else { "HTTP_ERROR" },
        if auth {
            "阿里云费用中心认证失败".into()
        } else {
            format!("Qwen 账户余额请求失败（HTTP {status}）")
        },
        !auth,
        Some(status),
        None,
        false,
        false,
        None,
    )
}

fn allow_host(url: &str) -> Result<(), ProviderError> {
    let host = url.split("://").nth(1).unwrap_or("");
    let host = host.split(['/', '?', '#']).next().unwrap_or("");
    let host = host.split(':').next().unwrap_or("");
    if host == "business.aliyuncs.com" || host == "bailian.console.aliyun.com" {
        Ok(())
    } else {
        Err(ProviderError {
            code: "FORBIDDEN_HOST".to_string(),
            message: "Qwen 请求被限制在官方域名".to_string(),
            retryable: false,
        })
    }
}

#[cfg(test)]
pub fn parse_balance(body: &str) -> Result<Vec<MonetaryBalance>, ProviderError> {
    let value: serde_json::Value = serde_json::from_str(body).map_err(|_| schema())?;
    if let Some(error) = business_error(&value) {
        return Err(error);
    }
    for node in candidate_nodes(&value) {
        if let Some(balance) = balance_from(node) {
            return Ok(vec![balance]);
        }
    }
    Err(schema())
}

#[cfg(test)]
fn candidate_nodes(value: &serde_json::Value) -> Vec<&serde_json::Value> {
    let mut nodes = vec![value];
    for name in ["output", "data", "result"] {
        if let Some(child) = value.get(name).filter(|item| item.is_object()) {
            nodes.push(child);
        }
    }
    nodes
}

#[cfg(test)]
fn balance_from(node: &serde_json::Value) -> Option<MonetaryBalance> {
    let explicit = first_number(
        node,
        &["available_amount", "total_balance", "balance", "amount"],
    );
    let used = first_number(node, &["used_amount"]);
    let total = first_number(node, &["total_amount", "total_balance"]);
    let available = explicit.or(match (total, used) {
        (Some(total), Some(used)) => Some(total - used),
        (Some(total), None) => Some(total),
        _ => None,
    });
    let available = available?;
    let currency = node
        .get("currency")
        .and_then(|item| item.as_str())
        .unwrap_or("CNY");
    Some(MonetaryBalance {
        currency: currency.to_string(),
        available: Some(available),
        cash: None,
        granted: None,
        voucher: None,
        kind: None,
    })
}

#[cfg(test)]
fn first_number(node: &serde_json::Value, names: &[&str]) -> Option<f64> {
    for name in names {
        if let Some(amount) = node.get(*name).and_then(number_of) {
            return Some(amount);
        }
    }
    None
}

#[cfg(test)]
fn business_error(value: &serde_json::Value) -> Option<ProviderError> {
    let code = value.get("code")?;
    if success_code(code) {
        return None;
    }
    let raw = match code {
        serde_json::Value::String(text) => text.clone(),
        other => other.to_string(),
    };
    let auth = raw.to_ascii_lowercase().contains("apikey")
        || raw.to_ascii_lowercase().contains("unauthorized")
        || raw.to_ascii_lowercase().contains("forbidden")
        || raw.to_ascii_lowercase().contains("invalidaccess");
    let message = value
        .get("message")
        .and_then(|item| item.as_str())
        .unwrap_or("Qwen 返回业务错误");
    Some(ProviderError {
        code: if auth {
            "UNAUTHORIZED"
        } else {
            "PROVIDER_REJECTED"
        }
        .to_string(),
        message: super::common::safe_note(message),
        retryable: false,
    })
}
fn success_code(code: &serde_json::Value) -> bool {
    match code {
        serde_json::Value::Null => true,
        serde_json::Value::Number(number) => {
            number.as_i64() == Some(0) || number.as_i64() == Some(200)
        }
        serde_json::Value::String(text) => {
            let trimmed = text.trim();
            trimmed.is_empty()
                || matches!(trimmed, "0" | "200" | "Success" | "success" | "OK" | "ok")
        }
        _ => false,
    }
}
fn schema() -> ProviderError {
    ProviderError {
        code: "SCHEMA_CHANGED".to_string(),
        message: "Qwen 余额响应无法识别，已暂停自动刷新".to_string(),
        retryable: false,
    }
}

fn parse_account_balance(body: &str) -> Result<MonetaryBalance, ProviderError> {
    let value: serde_json::Value = serde_json::from_str(body).map_err(|_| schema())?;
    if !business_success(&value) {
        return Err(bss_business_error(&value));
    }
    let data = value.get("Data").ok_or_else(schema)?;
    let available = data
        .get("AvailableAmount")
        .and_then(number_of)
        .ok_or_else(schema)?;
    let currency = data
        .get("Currency")
        .and_then(|item| item.as_str())
        .filter(|item| !item.is_empty())
        .unwrap_or("CNY");
    Ok(MonetaryBalance {
        currency: currency.to_string(),
        available: Some(available),
        cash: data.get("AvailableCashAmount").and_then(number_of),
        granted: None,
        voucher: None,
        kind: None,
    })
}

struct PackagePage {
    windows: Vec<QuotaWindow>,
    count: usize,
    total: Option<usize>,
}

fn parse_packages(body: &str) -> Result<PackagePage, ProviderError> {
    let value: serde_json::Value = serde_json::from_str(body).map_err(|_| schema())?;
    if !business_success(&value) {
        return Err(bss_business_error(&value));
    }
    let data = value.get("Data").ok_or_else(schema)?;
    let rows = instance_list(data);
    let total = data
        .get("TotalCount")
        .or_else(|| value.get("Total"))
        .and_then(|v| {
            v.as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .or_else(|| v.as_str()?.parse::<usize>().ok())
        });
    let count = rows.len();
    let windows = rows
        .into_iter()
        .filter(|row| package_available(row) && model_studio_package(row))
        .filter_map(package_window)
        .collect();
    Ok(PackagePage {
        windows,
        count,
        total,
    })
}

fn business_success(value: &serde_json::Value) -> bool {
    if value.get("Success").and_then(|item| item.as_bool()) == Some(false) {
        return false;
    }
    match value.get("Code") {
        None => value.get("Data").is_some(),
        Some(code) => success_code(code),
    }
}

fn bss_business_error(value: &serde_json::Value) -> ProviderError {
    let raw = match value.get("Code") {
        Some(serde_json::Value::String(text)) => text.clone(),
        Some(other) => other.to_string(),
        None => String::new(),
    };
    let lower = raw.to_ascii_lowercase();
    if let Some(error) = bss_network_policy_error(&lower) {
        return error;
    }
    let auth = lower.contains("accesskey")
        || lower.contains("signature")
        || lower.contains("forbidden")
        || lower.contains("unauthorized")
        || lower.contains("notauthorized")
        || lower.contains("nopermission");
    ProviderError {
        code: if auth {
            "UNAUTHORIZED"
        } else {
            "PROVIDER_REJECTED"
        }
        .to_string(),
        message: if auth {
            "阿里云费用中心认证失败"
        } else {
            "费用中心拒绝了余额查询"
        }
        .into(),
        retryable: false,
    }
}

fn bss_network_policy_error(code: &str) -> Option<ProviderError> {
    matches!(
        code,
        "invalidaccesskeyid.accesspolicydenied" | "accesskeyid.accesspolicydenied"
    )
    .then(|| ProviderError {
        code: "ACCESS_KEY_NETWORK_DENIED".into(),
        message: "阿里云网络访问策略拦截了账单 AccessKey。请在 RAM 核对该 AccessKey 和账号的 IP 白名单，允许工作台当前的出口 IP 后重试。".into(),
        retryable: false,
    })
}

fn instance_list(data: &serde_json::Value) -> Vec<&serde_json::Value> {
    let instances = data
        .get("Instances")
        .or_else(|| data.get("instances"))
        .unwrap_or(&serde_json::Value::Null);
    let list = instances
        .get("Instance")
        .or_else(|| instances.get("instance"))
        .unwrap_or(instances);
    match list {
        serde_json::Value::Array(items) => items.iter().collect(),
        serde_json::Value::Object(_) => vec![list],
        _ => Vec::new(),
    }
}

fn package_available(instance: &serde_json::Value) -> bool {
    match instance.get("Status").and_then(|item| item.as_str()) {
        Some(status) => status.eq_ignore_ascii_case("Available"),
        None => true,
    }
}

fn model_studio_package(instance: &serde_json::Value) -> bool {
    let mut text = String::new();
    for name in ["Remark", "PackageType", "CommodityCode", "InstanceId"] {
        if let Some(value) = instance.get(name).and_then(|item| item.as_str()) {
            text.push(' ');
            text.push_str(value);
        }
    }
    let lower = text.to_ascii_lowercase();
    [
        "sfm",
        "dashscope",
        "bailian",
        "qwen",
        "codingplan",
        "百炼",
        "通义",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn package_window(instance: &serde_json::Value) -> Option<QuotaWindow> {
    let remaining = instance.get("RemainingAmount").and_then(number_of)?;
    let total = instance
        .get("TotalAmount")
        .and_then(number_of)
        .filter(|value| *value > 0.0)?;
    let label = instance
        .get("Remark")
        .and_then(|item| item.as_str())
        .filter(|item| !item.trim().is_empty())
        .or_else(|| instance.get("PackageType").and_then(|item| item.as_str()))
        .unwrap_or("百炼资源包");
    let id = instance
        .get("InstanceId")
        .and_then(|item| item.as_str())
        .filter(|id| !id.is_empty())?;
    let unit = |field| {
        let raw = instance.get(field)?.as_str()?.trim();
        if raw.is_empty() {
            return None;
        }
        Some(match raw.to_ascii_lowercase().as_str() {
            "token" | "tokens" => "tokens".to_string(),
            "time" | "times" | "次" => "times".to_string(),
            _ => super::common::safe_note(raw.chars().take(24).collect::<String>().as_str()),
        })
    };
    let total_unit = unit("TotalAmountUnit");
    let remaining_unit = unit("RemainingAmountUnit");
    if matches!((&total_unit, &remaining_unit), (Some(a), Some(b)) if !a.eq_ignore_ascii_case(b)) {
        return None;
    }
    let unit = total_unit.or(remaining_unit);
    let used = (total - remaining).clamp(0.0, total);
    let used_percent = used / total * 100.0;
    Some(QuotaWindow {
        id: format!("pkg-{id}"),
        label: super::common::safe_note(label),
        used_percent: Some(used_percent),
        remaining_percent: Some((100.0 - used_percent).clamp(0.0, 100.0)),
        used: Some(used),
        limit: Some(total),
        window_minutes: None,
        reset_at: instance
            .get("ExpiryTime")
            .and_then(|item| item.as_str())
            .map(str::to_string),
        unit,
    })
}

#[cfg(test)]
mod tests {
    use super::super::http::HttpResponse;
    use super::*;
    use std::sync::Mutex;

    struct Script {
        routes: Mutex<Vec<(String, u16, String)>>,
        calls: Mutex<Vec<(String, String, String)>>,
    }

    #[test]
    fn paged_packages_keep_real_units_and_ignore_other_products() {
        let transport = Script {
            routes: Mutex::new(vec![
                ("PageNum=1".into(), 200, r#"{"Code":"Success","Data":{"TotalCount":"2","Instances":{"Instance":[{"InstanceId":"security-token","Remark":"Security token","RemainingAmount":"1","TotalAmount":"2"}]}}}"#.into()),
                ("PageNum=2".into(), 200, r#"{"Code":"Success","Data":{"TotalCount":"2","Instances":{"Instance":[{"InstanceId":"sfm-2","CommodityCode":"sfm","RemainingAmount":"250","TotalAmount":"1000","RemainingAmountUnit":"Token","TotalAmountUnit":"tokens","ExpiryTime":"2027-01-01T00:00:00Z"}]}}}"#.into()),
            ]),
            calls: Mutex::new(Vec::new()),
        };
        let windows = query_packages(&transport, "test-id", "test-secret").unwrap();
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].id, "pkg-sfm-2");
        assert_eq!(windows[0].unit.as_deref(), Some("tokens"));
        assert_eq!(windows[0].used_percent, Some(75.0));
        assert_eq!(windows[0].reset_at.as_deref(), Some("2027-01-01T00:00:00Z"));
        assert_eq!(transport.calls.lock().unwrap().len(), 2);
    }

    impl HttpTransport for Script {
        fn get(&self, request: &HttpRequest) -> Result<HttpResponse, ProviderError> {
            self.record("GET", request, "");
            self.reply(&request.url)
        }
    }

    impl Script {
        fn record(&self, method: &str, request: &HttpRequest, body: &str) {
            self.calls.lock().expect("lock").push((
                method.to_string(),
                request.url.clone(),
                body.to_string(),
            ));
        }
        fn reply(&self, url: &str) -> Result<HttpResponse, ProviderError> {
            let routes = self.routes.lock().expect("lock");
            let found = routes
                .iter()
                .find(|(route, _, _)| url == route || url.contains(route));
            let Some((_, status, body)) = found else {
                return Ok(HttpResponse {
                    status: 404,
                    body: String::new(),
                    retry_after_secs: None,
                });
            };
            Ok(HttpResponse {
                status: *status,
                body: body.clone(),
                retry_after_secs: None,
            })
        }
    }

    fn script(routes: Vec<(&str, u16, &str)>) -> Script {
        Script {
            routes: Mutex::new(
                routes
                    .into_iter()
                    .map(|(url, status, body)| (url.to_string(), status, body.to_string()))
                    .collect(),
            ),
            calls: Mutex::new(Vec::new()),
        }
    }

    #[test]
    fn accepts_known_balance_fields_and_rejects_unknown_bodies() {
        let total =
            parse_balance(include_str!("../fixtures/qwen/balance_total_v1.json")).expect("total");
        assert_eq!(total[0].available, Some(51.2));
        assert_eq!(total[0].currency, "CNY");
        let nested = parse_balance(r#"{"code":"","output":{"balance":"12.50"}}"#).expect("balance");
        assert_eq!(nested[0].available, Some(12.5));
        let amount = parse_balance(r#"{"data":{"amount":3}}"#).expect("amount");
        assert_eq!(amount[0].available, Some(3.0));
        let available = parse_balance(
            r#"{"data":{"available_amount":9.5,"total_amount":10,"used_amount":0.5}}"#,
        )
        .expect("available");
        assert_eq!(available[0].available, Some(9.5));
        let derived =
            parse_balance(r#"{"data":{"total_amount":10,"used_amount":4}}"#).expect("derived");
        assert_eq!(derived[0].available, Some(6.0));
        let changed = parse_balance(r#"{"output":{"mystery":1}}"#).expect_err("schema");
        assert_eq!(changed.code, "SCHEMA_CHANGED");
    }

    #[test]
    fn body_error_code_is_not_treated_as_success() {
        let error =
            parse_balance(r#"{"code":"InvalidApiKey","message":"Invalid API-key provided."}"#)
                .expect_err("auth");
        assert_eq!(error.code, "UNAUTHORIZED");
        assert!(!error.message.to_ascii_lowercase().contains("sk-"));
    }

    #[test]
    fn billing_network_policy_rejection_names_the_ip_allowlist() {
        for status in [400, 200] {
            let body = r#"{"Code":"InvalidAccessKeyId.AccessPolicyDenied","Success":false,"Message":"credential detail must stay private"}"#;
            let transport = script(vec![("Action=QueryAccountBalance", status, body)]);
            let outcome = fetch(&transport, QwenSecrets {
                api_key: Some("synthetic-model-key"),
                access_key_id: Some("test-id"),
                access_key_secret: Some("test-secret"),
            });
            assert_eq!(outcome.snapshot.status, ProviderStatus::Unauthorized);
            let error = outcome.snapshot.error.unwrap();
            assert_eq!(error.code, "ACCESS_KEY_NETWORK_DENIED");
            assert!(error.message.contains("IP 白名单"));
            assert!(!error.message.contains("credential detail"));
            assert!(!error.retryable);
        }
    }

    #[test]
    fn normal_key_404_is_not_a_schema_pause() {
        let key = "sk-normal-test-key";
        let transport = script(vec![]);
        let outcome = fetch(&transport, only_key(key));
        assert_eq!(outcome.snapshot.status, ProviderStatus::Warning);
        assert_eq!(
            outcome.snapshot.error.as_ref().expect("error").code,
            "ACCOUNT_KEY_REQUIRED"
        );
        assert!(!outcome.schema_error);
        assert!(outcome
            .snapshot
            .error
            .as_ref()
            .expect("error")
            .message
            .contains("AccessKey"));
        assert!(!outcome
            .snapshot
            .error
            .as_ref()
            .expect("error")
            .message
            .contains("404"));
        assert!(transport.calls.lock().expect("lock").is_empty());
        let stored = serde_json::to_string(&outcome.snapshot).expect("json");
        assert!(!stored.contains(key));
    }

    #[test]
    fn payg_workspace_key_does_not_call_bailian() {
        let key = "sk-ws-payg-test-key";
        let transport = script(vec![]);
        let outcome = fetch(&transport, only_key(key));
        assert_eq!(outcome.snapshot.status, ProviderStatus::Warning);
        let error = outcome.snapshot.error.as_ref().expect("error");
        assert_eq!(error.code, "ACCOUNT_KEY_REQUIRED");
        assert!(error.message.contains("sk-ws-"));
        assert!(error.message.contains("按量付费"));
        assert!(!error.message.contains("404"));
        assert!(!error.message.contains("DashScope"));
        assert!(!error.message.contains("登录会话"));
        assert!(transport.calls.lock().expect("lock").is_empty());
        let stored = serde_json::to_string(&outcome.snapshot).expect("json");
        assert!(!stored.contains(key));
    }

    fn only_key(key: &str) -> QwenSecrets<'_> {
        QwenSecrets {
            api_key: Some(key),
            access_key_id: None,
            access_key_secret: None,
        }
    }

    #[test]
    fn token_plan_key_does_not_call_the_coding_plan_endpoint() {
        let key = "sk-sp-token-test-key";
        let transport = script(vec![]);
        let outcome = fetch(&transport, only_key(key));
        assert_eq!(outcome.snapshot.status, ProviderStatus::Warning);
        assert_eq!(
            outcome.snapshot.error.as_ref().expect("error").code,
            "TOKEN_PLAN_UNAVAILABLE"
        );
        assert!(outcome
            .snapshot
            .error
            .as_ref()
            .expect("error")
            .message
            .contains("Token Plan"));
        assert!(transport.calls.lock().expect("lock").is_empty());
        let stored = serde_json::to_string(&outcome.snapshot).expect("json");
        assert!(!stored.contains(key));
    }

    #[test]
    fn account_key_reads_bss_balance_and_model_studio_packages() {
        let id = "LTAIunittestkey1";
        let secret = "unittestsecretvalue1";
        let transport = script(vec![
            (
                "Action=QueryAccountBalance",
                200,
                r#"{"Code":"200","Success":true,"Data":{"AvailableAmount":"128.50","AvailableCashAmount":"100.00","Currency":"CNY"}}"#,
            ),
            (
                "Action=QueryResourcePackageInstances",
                200,
                r#"{"Code":"Success","Success":true,"Data":{"Instances":{"Instance":[{"Status":"Available","Remark":"百炼通用模型资源包","RemainingAmount":"80","TotalAmount":"100","InstanceId":"SFM-example-1","ExpiryTime":"2026-12-01T00:00:00Z","CommodityCode":"sfm"},{"Status":"Available","Remark":"标准存储包","RemainingAmount":"10","TotalAmount":"40","InstanceId":"OSSBAG-ignore","CommodityCode":"oss"}]}}}"#,
            ),
        ]);
        let outcome = fetch(
            &transport,
            QwenSecrets {
                api_key: Some("sk-normal-test-key"),
                access_key_id: Some(id),
                access_key_secret: Some(secret),
            },
        );
        assert_eq!(outcome.snapshot.status, ProviderStatus::Ok);
        assert!(!outcome.schema_error);
        assert_eq!(outcome.snapshot.monetary_balances[0].available, Some(128.5));
        assert_eq!(outcome.snapshot.monetary_balances[0].cash, Some(100.0));
        assert_eq!(outcome.snapshot.quota_windows.len(), 1);
        assert_eq!(outcome.snapshot.quota_windows[0].id, "pkg-SFM-example-1");
        assert_eq!(
            outcome.snapshot.quota_windows[0].remaining_percent,
            Some(80.0)
        );
        let calls = transport.calls.lock().expect("lock");
        assert!(calls
            .iter()
            .all(|(_, url, _)| url.starts_with("https://business.aliyuncs.com/")));
        assert!(calls
            .iter()
            .any(|(_, url, _)| url.contains("Action=QueryAccountBalance")));
        assert!(calls.iter().all(|(_, url, _)| !url.contains(secret)));
        drop(calls);
        let stored = serde_json::to_string(&outcome.snapshot).expect("json");
        assert!(!stored.contains(secret));
        assert!(!stored.contains(id));
        assert!(!stored.contains("sk-normal-test-key"));
    }
}
