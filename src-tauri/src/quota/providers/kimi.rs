use super::common::{
    fail_outcome, from_transport_error, http_failure, number_of, ok_outcome, FetchOutcome,
};
use super::http::{HttpRequest, HttpTransport};
use crate::quota::model::{
    MonetaryBalance, ProviderError, ProviderId, ProviderStatus, SnapshotSource,
};

const PARSER: &str = "kimi-balance-v1";

pub fn endpoint(region: Option<&str>) -> (&'static str, &'static str) {
    match region.unwrap_or("CN") {
        "GLOBAL" => ("https://api.moonshot.ai/v1/users/me/balance", "USD"),
        _ => ("https://api.moonshot.cn/v1/users/me/balance", "CNY"),
    }
}

pub fn fetch(transport: &dyn HttpTransport, api_key: &str, region: Option<&str>) -> FetchOutcome {
    let (url, currency) = endpoint(region);
    let response = match transport.get(&HttpRequest {
        url: url.to_string(),
        headers: vec![
            ("Authorization".to_string(), format!("Bearer {api_key}")),
            ("Accept".to_string(), "application/json".to_string()),
        ],
    }) {
        Ok(response) => response,
        Err(error) => {
            return from_transport_error(ProviderId::Kimi, SnapshotSource::OfficialApi, error)
        }
    };
    if !(200..300).contains(&response.status) {
        return http_failure(
            ProviderId::Kimi,
            SnapshotSource::OfficialApi,
            response.status,
            response.retry_after_secs,
            &response.body,
        );
    }
    match parse_balance(&response.body, currency) {
        Ok(balances) => ok_outcome(
            ProviderId::Kimi,
            SnapshotSource::OfficialApi,
            balances,
            Vec::new(),
            None,
            PARSER,
        ),
        Err(error) => fail_outcome(
            ProviderId::Kimi,
            SnapshotSource::OfficialApi,
            ProviderStatus::Error,
            &error.code,
            error.message,
            error.retryable,
            Some(response.status),
            None,
            error.code == "SCHEMA_CHANGED",
            false,
            Some(super::common::safe_note(&response.body)),
        ),
    }
}

pub fn parse_balance(body: &str, currency: &str) -> Result<Vec<MonetaryBalance>, ProviderError> {
    let value: serde_json::Value = serde_json::from_str(body).map_err(|_| schema())?;
    if let Some(code) = value.get("code") {
        let ok = code.as_i64() == Some(0) || code.as_u64() == Some(0) || code.as_str() == Some("0");
        if !ok {
            return Err(ProviderError {
                code: "PROVIDER_REJECTED".to_string(),
                message: text_field(&value, &["message", "msg"])
                    .unwrap_or_else(|| "Kimi 余额接口返回错误".to_string()),
                retryable: false,
            });
        }
    }
    if value.get("status").and_then(|item| item.as_bool()) == Some(false) {
        return Err(ProviderError {
            code: "PROVIDER_REJECTED".to_string(),
            message: "Kimi 余额接口 status 不为 true".to_string(),
            retryable: false,
        });
    }
    let data = value
        .get("data")
        .filter(|item| item.is_object())
        .unwrap_or(&value);
    let available = data.get("available_balance").and_then(number_of);
    let cash = data.get("cash_balance").and_then(number_of);
    let voucher = data.get("voucher_balance").and_then(number_of);
    if available.is_none() && cash.is_none() && voucher.is_none() {
        return Err(schema());
    }
    Ok(vec![MonetaryBalance {
        currency: currency.to_string(),
        available,
        cash,
        granted: None,
        voucher,
        kind: None,
    }])
}

fn text_field(value: &serde_json::Value, names: &[&str]) -> Option<String> {
    names.iter().find_map(|name| {
        value
            .get(*name)
            .and_then(|item| item.as_str())
            .map(str::to_string)
    })
}

fn schema() -> ProviderError {
    ProviderError {
        code: "SCHEMA_CHANGED".to_string(),
        message: "Kimi 余额响应无法识别，已暂停自动刷新".to_string(),
        retryable: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn domestic_fixture_is_cny_and_global_is_usd() {
        let body = include_str!("../fixtures/kimi/balance_cn_v1.json");
        let balances = parse_balance(body, endpoint(Some("CN")).1).expect("parse");
        assert_eq!(balances[0].currency, "CNY");
        assert_eq!(balances[0].available, Some(124.4));
        assert_eq!(balances[0].voucher, Some(20.0));
        assert_eq!(balances[0].cash, Some(104.4));
        assert_eq!(endpoint(Some("GLOBAL")).1, "USD");
        assert_eq!(
            endpoint(None).0,
            "https://api.moonshot.cn/v1/users/me/balance"
        );
    }
}
