use crate::quota::model::{Health, ProviderSnapshot, ProviderStatus};

pub fn classify(snapshot: &ProviderSnapshot) -> Health {
    match snapshot.status {
        ProviderStatus::NotConfigured => Health::Offline,
        ProviderStatus::Unauthorized | ProviderStatus::Error => Health::Error,
        ProviderStatus::Warning => Health::Warning,
        ProviderStatus::Ok => worse(quota_health(snapshot), balance_health(snapshot)),
    }
}

fn quota_health(snapshot: &ProviderSnapshot) -> Health {
    let mut tightest: Option<f64> = None;
    for window in &snapshot.quota_windows {
        if let Some(remaining) = window.remaining_percent {
            tightest = Some(match tightest {
                Some(current) if current <= remaining => current,
                _ => remaining,
            });
        }
    }
    match tightest {
        Some(remaining) if remaining < 10.0 => Health::Critical,
        Some(remaining) if remaining < 15.0 => Health::Warning,
        _ => Health::Normal,
    }
}

fn balance_health(snapshot: &ProviderSnapshot) -> Health {
    let mut health = Health::Normal;
    for balance in &snapshot.monetary_balances {
        if !balance.counts_as_wallet() {
            continue;
        }
        let Some(available) = balance.available else {
            continue;
        };
        let next = if balance.currency == "USD" {
            if available < 1.0 {
                Health::Critical
            } else if available < 5.0 {
                Health::Warning
            } else {
                Health::Normal
            }
        } else if available < 5.0 {
            Health::Critical
        } else if available < 20.0 {
            Health::Warning
        } else {
            Health::Normal
        };
        health = worse(health, next);
    }
    health
}

fn worse(left: Health, right: Health) -> Health {
    fn rank(health: Health) -> u8 {
        match health {
            Health::Normal => 0,
            Health::Warning => 1,
            Health::Critical => 2,
            Health::Error => 3,
            Health::Offline => 4,
        }
    }
    if rank(left) >= rank(right) {
        left
    } else {
        right
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::quota::model::{ProviderError, ProviderId, QuotaWindow, SnapshotSource};

    fn snapshot(status: ProviderStatus, remaining: Option<f64>) -> ProviderSnapshot {
        ProviderSnapshot {
            subscription_resets: None,
            provider: ProviderId::Codex,
            account_id: None,
            display_name: "Codex".into(),
            status,
            source: SnapshotSource::Cli,
            plan: None,
            monetary_balances: Vec::new(),
            quota_windows: remaining
                .map(|value| QuotaWindow {
                    id: "weekly".into(),
                    label: "Weekly".into(),
                    used_percent: Some(100.0 - value),
                    remaining_percent: Some(value),
                    used: None,
                    limit: None,
                    window_minutes: Some(10080),
                    reset_at: None,
                    unit: None,
                })
                .into_iter()
                .collect(),
            last_updated: None,
            error: None,
            parser_version: None,
            debug_note: None,
        }
    }

    #[test]
    fn health_comes_from_the_engine_not_a_provider_color() {
        assert_eq!(
            classify(&snapshot(ProviderStatus::NotConfigured, None)),
            Health::Offline
        );
        assert_eq!(
            classify(&snapshot(ProviderStatus::Unauthorized, None)),
            Health::Error
        );
        let mut warning = snapshot(ProviderStatus::Error, None);
        warning.error = Some(ProviderError {
            code: "SCHEMA_CHANGED".into(),
            message: "响应结构无法识别".into(),
            retryable: false,
        });
        assert_eq!(classify(&warning), Health::Error);
        assert_eq!(
            classify(&snapshot(ProviderStatus::Ok, Some(38.0))),
            Health::Normal
        );
        assert_eq!(
            classify(&snapshot(ProviderStatus::Ok, Some(12.0))),
            Health::Warning
        );
        assert_eq!(
            classify(&snapshot(ProviderStatus::Ok, Some(9.0))),
            Health::Critical
        );
    }

    #[test]
    fn zero_dollar_credits_do_not_override_a_healthy_quota() {
        use crate::quota::model::MonetaryBalance;
        let mut healthy = snapshot(ProviderStatus::Ok, Some(99.0));
        healthy.monetary_balances.push(MonetaryBalance {
            currency: "USD".into(),
            available: Some(0.0),
            cash: None,
            granted: None,
            voucher: None,
            kind: Some("credits".into()),
        });
        assert_eq!(classify(&healthy), Health::Normal);

        let mut wallet = snapshot(ProviderStatus::Ok, Some(99.0));
        wallet.provider = ProviderId::Deepseek;
        wallet.monetary_balances.push(MonetaryBalance {
            currency: "USD".into(),
            available: Some(0.0),
            cash: None,
            granted: None,
            voucher: None,
            kind: None,
        });
        assert_eq!(classify(&wallet), Health::Critical);
    }
}
