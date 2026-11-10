use super::common::{
    fail_outcome, from_transport_error, http_failure, number_of, ok_outcome, FetchOutcome,
};
use super::http::{HttpRequest, HttpTransport};
use crate::quota::model::{MonetaryBalance, ProviderError, ProviderId, SnapshotSource};

const URL: &str = "https://api.deepseek.com/user/balance";
const PARSER: &str = "deepseek-balance-v1";

pub fn fetch(transport: &dyn HttpTransport, api_key: &str) -> FetchOutcome {
    let response = match transport.get(&HttpRequest {
        url: URL.to_string(),
        headers: vec![
            ("Authorization".to_string(), format!("Bearer {api_key}")),
            ("Accept".to_string(), "application/json".to_string()),
        ],
    }) {
        Ok(response) => response,
        Err(error) => {
            return from_transport_error(ProviderId::Deepseek, SnapshotSource::OfficialApi, error)
        }
    };
    if !(200..300).contains(&response.status) {
        return http_failure(
            ProviderId::Deepseek,
            SnapshotSource::OfficialApi,
            response.status,
            response.retry_after_secs,
            &response.body,
        );
    }
    match parse_balance(&response.body) {
        Ok(balances) => ok_outcome(
            ProviderId::Deepseek,
            SnapshotSource::OfficialApi,
            balances,
            Vec::new(),
            None,
            PARSER,
        ),
        Err(error) => fail_outcome(
            ProviderId::Deepseek,
            SnapshotSource::OfficialApi,
            crate::quota::model::ProviderStatus::Error,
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

pub fn parse_balance(body: &str) -> Result<Vec<MonetaryBalance>, ProviderError> {
    let value: serde_json::Value = serde_json::from_str(body).map_err(|_| schema())?;
    let infos = value
        .get("balance_infos")
        .and_then(|item| item.as_array())
        .ok_or_else(schema)?;
    let mut balances = Vec::new();
    for info in infos {
        let currency = info
            .get("currency")
            .and_then(|item| item.as_str())
            .unwrap_or("CNY");
        let available = info.get("total_balance").and_then(number_of);
        let granted = info.get("granted_balance").and_then(number_of);
        let cash = info.get("topped_up_balance").and_then(number_of);
        if available.is_none() && granted.is_none() && cash.is_none() {
            return Err(schema());
        }
        balances.push(MonetaryBalance {
            currency: currency.to_string(),
            available,
            cash,
            granted,
            voucher: None,
            kind: None,
        });
    }
    Ok(balances)
}

fn schema() -> ProviderError {
    ProviderError {
        code: "SCHEMA_CHANGED".to_string(),
        message: "DeepSeek 余额响应无法识别，已暂停自动刷新".to_string(),
        retryable: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::quota::model::ProviderStatus;

    struct Fixed {
        status: u16,
        body: String,
        auth: std::sync::Mutex<String>,
    }

    impl HttpTransport for Fixed {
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
            *self.auth.lock().expect("lock") = auth;
            Ok(super::super::http::HttpResponse {
                status: self.status,
                body: self.body.clone(),
                retry_after_secs: None,
            })
        }
    }

    #[test]
    fn parses_string_balances_without_keeping_the_key() {
        let body = include_str!("../fixtures/deepseek/balance_v1.json");
        let balances = parse_balance(body).expect("parse");
        assert_eq!(balances[0].currency, "CNY");
        assert_eq!(balances[0].available, Some(82.63));
        assert_eq!(balances[0].cash, Some(72.63));
        assert_eq!(balances[0].granted, Some(10.0));
        let key = "sk-unit-test-deepseek";
        let transport = Fixed {
            status: 200,
            body: body.to_string(),
            auth: std::sync::Mutex::new(String::new()),
        };
        let outcome = fetch(&transport, key);
        let stored = serde_json::to_string(&outcome.snapshot).expect("json");
        assert!(!stored.contains(key));
        assert_eq!(outcome.snapshot.status, ProviderStatus::Ok);
        assert_eq!(
            transport.auth.lock().expect("lock").as_str(),
            "Bearer sk-unit-test-deepseek"
        );
    }

    #[test]
    fn unknown_body_pauses_as_schema_change() {
        let error = parse_balance("{\"unexpected\":true}").expect_err("schema");
        assert_eq!(error.code, "SCHEMA_CHANGED");
    }
}
