use crate::quota::model::AlertRule;
use crate::quota::model::{ProviderSnapshot, QuotaWindow};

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
        if rule.provider != snapshot.provider {
            continue;
        }
        let measured = if rule.metric == "balance.available" {
            snapshot
                .monetary_balances
                .iter()
                .filter(|balance| balance.counts_as_wallet())
                .find_map(|balance| {
                    let value = balance.available?;
                    rule_matches(rule, value).then_some((value, balance.currency.as_str()))
                })
        } else {
            metric_value(snapshot, &rule.metric)
                .filter(|value| rule_matches(rule, *value))
                .map(|value| (value, "%"))
        };
        let Some((value, unit)) = measured else {
            continue;
        };
        if let Some(previous) = last_fired(&rule.id) {
            let elapsed = (now - previous).num_minutes();
            if elapsed < 0 || !cooldown_elapsed(rule.cooldown_minutes, elapsed as u32) {
                continue;
            }
        }
        fired.push(FiredAlert {
            rule_id: rule.id.clone(),
            metric: rule.metric.clone(),
            message: format!(
                "{} 当前 {:.2} {}，阈值 {:.2} {}",
                rule.provider.display_name(),
                value,
                unit,
                rule.threshold,
                unit
            ),
        });
    }
    fired
}

pub fn metric_value(snapshot: &ProviderSnapshot, metric: &str) -> Option<f64> {
    let id = metric
        .strip_prefix("quota.")?
        .strip_suffix(".remaining_percent")?;
    if let Some(window) = snapshot.quota_windows.iter().find(|window| window.id == id) {
        return window.remaining_percent;
    }
    if id == "weekly" {
        return snapshot
            .quota_windows
            .iter()
            .find(|window| is_weekly(window))
            .and_then(|window| window.remaining_percent);
    }
    if id == "credits" {
        return snapshot
            .quota_windows
            .iter()
            .find(|window| {
                window.id.contains("credit") || window.label.to_ascii_lowercase().contains("credit")
            })
            .and_then(|window| window.remaining_percent);
    }
    None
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
    use crate::quota::model::ProviderId;

    fn rule() -> AlertRule {
        AlertRule {
            id: "codex-weekly".into(),
            provider: ProviderId::Codex,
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
}
