use crate::quota::model::AlertRule;
use crate::quota::model::{AlertProvider, ProviderSnapshot, QuotaWindow};
use crate::quota::{database, error::AppError, model::ProviderId};

const NETWORK_NOTICE_ID: &str = "monitor-network-notice";

pub fn record_network_notice(
    db: &rusqlite::Connection,
    provider: ProviderId,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<Option<String>, AppError> {
    let previous = database::latest_alert_time(db, NETWORK_NOTICE_ID)?
        .and_then(|value| chrono::DateTime::parse_from_rfc3339(&value).ok());
    if previous.is_some_and(|value| now.signed_duration_since(value) < chrono::Duration::hours(1)) {
        return Ok(None);
    }
    let message = format!(
        "{} 额度自动监测暂时无法连接。请检查网络，或确认所需的 VPN 已连接。自动重试已放缓。",
        provider.display_name()
    );
    database::insert_alert_event(
        db,
        NETWORK_NOTICE_ID,
        AlertProvider::Remote(provider),
        "monitor.network",
        &message,
    )?;
    Ok(Some(message))
}

pub struct FiredAlert {
    pub rule_id: String,
    pub metric: String,
    pub message: String,
}

pub fn collect(
    rules: &[AlertRule],
    snapshot: &ProviderSnapshot,
    now: chrono::DateTime<chrono::Utc>,
    last_fired: impl Fn(&str) -> Option<chrono::DateTime<chrono::Utc>>,
) -> Vec<FiredAlert> {
    let mut fired = Vec::new();
    for rule in rules {
        if rule.provider != AlertProvider::Remote(snapshot.provider)
            || !ready(rule, now, last_fired(&rule.id))
        {
            continue;
        }
        let measured = if let Some(currency) = rule.metric.strip_prefix("balance.available.") {
            snapshot
                .monetary_balances
                .iter()
                .filter(|balance| {
                    balance.counts_as_wallet() && balance.currency.eq_ignore_ascii_case(currency)
                })
                .find_map(|balance| {
                    let value = balance.available?;
                    rule_matches(rule, value).then_some((value, currency, "可用余额"))
                })
        } else {
            subscription_value(snapshot, rule).map(|value| (value, "%", "订阅可用额度"))
        };
        let Some((value, unit, label)) = measured else {
            continue;
        };
        fired.push(FiredAlert {
            rule_id: rule.id.clone(),
            metric: rule.metric.clone(),
            message: format!(
                "{} {} {:.2} {}，阈值 {:.2} {}",
                rule.provider.display_name(),
                label,
                value,
                unit,
                rule.threshold,
                unit
            ),
        });
    }
    fired
}

pub fn ready(
    rule: &AlertRule,
    now: chrono::DateTime<chrono::Utc>,
    last: Option<chrono::DateTime<chrono::Utc>>,
) -> bool {
    rule.enabled
        && last.is_none_or(|previous| {
            let elapsed = (now - previous).num_minutes();
            elapsed >= 0 && cooldown_elapsed(rule.cooldown_minutes, elapsed as u32)
        })
}

fn subscription_value(snapshot: &ProviderSnapshot, rule: &AlertRule) -> Option<f64> {
    snapshot
        .quota_windows
        .iter()
        .filter(|window| window.id != "credits" && !window.id.starts_with("pkg-"))
        .filter(|window| match rule.metric.as_str() {
            "quota.weekly.remaining_percent" => is_weekly(window),
            "quota.subscription.remaining_percent" => true,
            _ => false,
        })
        .filter_map(|window| window.remaining_percent)
        .filter(|value| rule_matches(rule, *value))
        .min_by(f64::total_cmp)
}

fn is_weekly(window: &QuotaWindow) -> bool {
    window.id == "weekly"
        || window.label.to_ascii_lowercase().contains("week")
        || window.label.contains("每周")
        || window
            .window_minutes
            .map(|minutes| (6 * 24 * 60..=8 * 24 * 60).contains(&minutes))
            .unwrap_or(false)
}

pub fn rule_matches(rule: &AlertRule, value: f64) -> bool {
    rule.enabled && rule.operator.matches(value, rule.threshold)
}

pub fn cooldown_elapsed(cooldown_minutes: u32, elapsed_minutes: u32) -> bool {
    elapsed_minutes >= cooldown_minutes
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::quota::model::AlertOperator;

    fn rule() -> AlertRule {
        AlertRule {
            id: "codex-weekly".into(),
            provider: AlertProvider::Remote(ProviderId::Codex),
            metric: "quota.weekly.remaining_percent".into(),
            operator: AlertOperator::Lt,
            threshold: 15.0,
            cooldown_minutes: 30,
            enabled: true,
        }
    }

    #[test]
    fn threshold_and_cooldown_follow_the_rule() {
        let rule = rule();
        assert!(rule_matches(&rule, 14.9));
        assert!(!rule_matches(&rule, 15.0));
        assert!(!cooldown_elapsed(30, 29));
        assert!(cooldown_elapsed(30, 30));
    }

    #[test]
    fn balance_currency_and_subscription_rules_use_independent_sources() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        database::migrate(&db).unwrap();
        database::update_alert_rule(&db, "glm-balance", 20.0, true).unwrap();
        database::update_alert_rule(&db, "glm-balance-usd", 5.0, true).unwrap();
        let rules = database::list_alert_rules(&db).unwrap();
        let mut snapshot: ProviderSnapshot = serde_json::from_value(serde_json::json!({
            "provider": "glm", "displayName": "GLM", "status": "ok", "source": "official_api",
            "monetaryBalances": [
                {"currency": "CNY", "available": 22},
                {"currency": "USD", "available": 4},
                {"currency": "CNY", "available": 1, "kind": "credits"}
            ],
            "quotaWindows": [
                {"id": "pkg-example", "label": "每周资源包", "remainingPercent": 1},
                {"id": "weekly", "label": "每周", "remainingPercent": 9}
            ]
        }))
        .unwrap();
        let now = chrono::Utc::now();
        let fired = collect(&rules, &snapshot, now, |_| None);
        assert_eq!(fired.len(), 2);
        assert!(fired.iter().any(|alert| alert.rule_id == "glm-balance-usd"
            && alert.message.contains("可用余额 4.00 USD")));
        assert!(fired
            .iter()
            .any(|alert| alert.rule_id == "glm-weekly"
                && alert.message.contains("订阅可用额度 9.00 %")));
        let fired = collect(&rules, &snapshot, now, |id| {
            (id == "glm-balance-usd").then_some(now)
        });
        assert_eq!(fired.len(), 1);
        assert_eq!(fired[0].rule_id, "glm-weekly");
        snapshot.monetary_balances.clear();
        snapshot.quota_windows.pop();
        assert!(collect(&rules, &snapshot, now, |_| None).is_empty());
    }

    #[test]
    fn grok_rule_uses_the_lowest_confirmed_subscription_window() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        database::migrate(&db).unwrap();
        let rules = database::list_alert_rules(&db).unwrap();
        let mut snapshot: ProviderSnapshot = serde_json::from_value(serde_json::json!({
            "provider": "grok", "displayName": "Grok", "status": "ok", "source": "cli",
            "monetaryBalances": [],
            "quotaWindows": [
                {"id": "credits", "label": "CLI 返回的用量窗口", "remainingPercent": 1},
                {"id": "usage", "label": "5 小时", "remainingPercent": 14},
                {"id": "weekly", "label": "每周", "remainingPercent": 8}
            ]
        }))
        .unwrap();
        let now = chrono::Utc::now();
        let fired = collect(&rules, &snapshot, now, |_| None);
        assert_eq!(fired.len(), 1);
        assert!(fired[0].message.contains("订阅可用额度 8.00 %"));
        snapshot.quota_windows.truncate(1);
        assert!(collect(&rules, &snapshot, now, |_| None).is_empty());
    }

    #[test]
    fn network_notices_share_a_persisted_cooldown_across_providers() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        database::migrate(&db).unwrap();
        let now = chrono::Utc::now();
        assert!(record_network_notice(&db, ProviderId::Codex, now)
            .unwrap()
            .unwrap()
            .contains("VPN"));
        assert!(
            record_network_notice(&db, ProviderId::Grok, now + chrono::Duration::minutes(30))
                .unwrap()
                .is_none()
        );
        assert_eq!(database::list_alert_events(&db, 100).unwrap().len(), 1);
        assert!(
            record_network_notice(&db, ProviderId::Grok, now + chrono::Duration::minutes(61))
                .unwrap()
                .is_some()
        );
    }
}
