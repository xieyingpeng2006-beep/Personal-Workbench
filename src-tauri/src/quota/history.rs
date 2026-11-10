use chrono::{DateTime, Duration, Utc};

use crate::quota::model::{HistoryPoint, HistoryReport, ProviderId, QuotaSummary, RangeSummary};

#[derive(Debug, Clone)]
pub struct BalanceRow {
    pub recorded_at: String,
    pub currency: String,
    pub available: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct QuotaRow {
    pub recorded_at: String,
    pub window_id: String,
    pub label: String,
    pub remaining_percent: Option<f64>,
    pub reset_at: Option<String>,
}

pub fn build(
    provider: ProviderId,
    balances: &[BalanceRow],
    quotas: &[QuotaRow],
    now: DateTime<Utc>,
) -> HistoryReport {
    let currency = dominant_currency(balances);
    let points = balances
        .iter()
        .filter(|row| {
            currency
                .as_ref()
                .map(|item| item == &row.currency)
                .unwrap_or(true)
        })
        .filter_map(|row| parse_time(&row.recorded_at).map(|time| (time, row.available)))
        .collect::<Vec<_>>();
    let latest_available = points.iter().rev().find_map(|(_, available)| *available);
    HistoryReport {
        provider,
        display_name: provider.display_name().to_string(),
        currency: currency.clone(),
        day: summarize(
            "24 小时",
            &points,
            now - Duration::hours(24),
            latest_available,
        ),
        week: summarize("7 天", &points, now - Duration::days(7), latest_available),
        month: summarize("30 天", &points, now - Duration::days(30), latest_available),
        series: points
            .iter()
            .map(|(time, available)| HistoryPoint {
                recorded_at: time.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
                available: *available,
                currency: currency.clone(),
            })
            .collect(),
        quotas: quota_summaries(quotas, latest_snapshot_time(balances, quotas)),
    }
}

fn dominant_currency(rows: &[BalanceRow]) -> Option<String> {
    let mut counts: Vec<(String, usize)> = Vec::new();
    for row in rows {
        if let Some(found) = counts
            .iter_mut()
            .find(|(currency, _)| currency == &row.currency)
        {
            found.1 += 1;
        } else {
            counts.push((row.currency.clone(), 1));
        }
    }
    counts.sort_by_key(|item| std::cmp::Reverse(item.1));
    counts.into_iter().next().map(|(currency, _)| currency)
}

fn summarize(
    label: &str,
    points: &[(DateTime<Utc>, Option<f64>)],
    start: DateTime<Utc>,
    latest_available: Option<f64>,
) -> RangeSummary {
    let window: Vec<f64> = points
        .iter()
        .filter(|(time, _)| *time >= start)
        .filter_map(|(_, available)| *available)
        .collect();
    if window.len() < 2 {
        return RangeSummary {
            label: label.to_string(),
            delta: None,
            spend: None,
            average_daily_spend: None,
            estimated_exhaustion: None,
        };
    }
    let first = window[0];
    let last = *window.last().expect("len checked");
    let spend = (first - last).max(0.0);
    let elapsed_days = points
        .iter()
        .filter(|(time, available)| *time >= start && available.is_some())
        .map(|(time, _)| *time)
        .collect::<Vec<_>>();
    let days = elapsed_days
        .last()
        .zip(elapsed_days.first())
        .map(|(end, begin)| (*end - *begin).num_seconds() as f64 / 86_400.0)
        .unwrap_or(0.0);
    let average = if days >= 1.0 / 24.0 {
        Some(spend / days)
    } else {
        None
    };
    let estimated = average
        .filter(|value| *value > 0.0)
        .and_then(|value| latest_available.map(|available| eta(available / value)));
    RangeSummary {
        label: label.to_string(),
        delta: Some(last - first),
        spend: Some(spend),
        average_daily_spend: average,
        estimated_exhaustion: estimated,
    }
}

/// 最新一次快照的时间戳。钱包行与额度行都由 `database::record_snapshot` 用
/// `snapshot.last_updated` 统一写入，因此两侧 recorded_at 的最大值就是最新快照时间。
/// 不能只取额度行的最大值：当最新一次刷新里所有资源包都已过期/用完时，新快照不会
/// 再写入任何额度行，纯额度行的最大值会停在旧快照，旧 window id 就会复活成幽灵行；
/// 钱包行（每次刷新都会写）能把这种情况兜住。
fn latest_snapshot_time(balances: &[BalanceRow], quotas: &[QuotaRow]) -> Option<DateTime<Utc>> {
    balances
        .iter()
        .filter_map(|row| parse_time(&row.recorded_at))
        .chain(quotas.iter().filter_map(|row| parse_time(&row.recorded_at)))
        .max()
}

/// 只保留「最新一次快照里仍然存在」的 window（按 window_id 判定），但每个保留的
/// window 仍使用它的全部历史来计算日消耗/预计耗尽。旧 parser 的 window id 带行下标
/// 和模型 slug（`pack-0`、`pack-4`…），同一资源包跨刷新会换 id；这些旧 id 不在最新
/// 快照里，因此不再作为幽灵行出现在消耗表。
fn quota_summaries(rows: &[QuotaRow], latest_snapshot: Option<DateTime<Utc>>) -> Vec<QuotaSummary> {
    let Some(latest_at) = latest_snapshot else {
        return Vec::new();
    };
    let mut ids: Vec<String> = Vec::new();
    for row in rows
        .iter()
        .filter(|row| parse_time(&row.recorded_at) == Some(latest_at))
    {
        if !ids.iter().any(|id| id == &row.window_id) {
            ids.push(row.window_id.clone());
        }
    }
    ids.into_iter()
        .filter_map(|id| {
            let group: Vec<&QuotaRow> = rows.iter().filter(|row| row.window_id == id).collect();
            let points: Vec<(DateTime<Utc>, f64)> = group
                .iter()
                .filter_map(|row| {
                    let time = parse_time(&row.recorded_at)?;
                    let remaining = row.remaining_percent?;
                    Some((time, remaining))
                })
                .collect();
            let latest = group.last()?;
            let burn = burn_per_day(&points);
            let remaining = latest.remaining_percent;
            let estimated = burn
                .filter(|value| *value > 0.0)
                .and_then(|value| remaining.map(|left| eta(left / value)));
            Some(QuotaSummary {
                window_id: id,
                label: latest.label.clone(),
                remaining_percent: remaining,
                burn_percent_per_day: burn,
                reset_at: latest.reset_at.clone(),
                estimated_exhaustion: estimated,
            })
        })
        .collect()
}

fn burn_per_day(points: &[(DateTime<Utc>, f64)]) -> Option<f64> {
    let first = points.first()?;
    let last = points.last()?;
    let days = (last.0 - first.0).num_seconds() as f64 / 86_400.0;
    if days < 1.0 / 24.0 {
        return None;
    }
    Some(((first.1 - last.1) / days).max(0.0))
}

fn eta(days: f64) -> String {
    if !days.is_finite() || days < 0.0 {
        return "无法估计".to_string();
    }
    if days < 1.0 / 24.0 {
        "不到 1 小时".to_string()
    } else if days < 2.0 {
        format!("{:.0} 小时后", (days * 24.0).round())
    } else {
        format!("{:.1} 天后", days)
    }
}

fn parse_time(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|time| time.with_timezone(&Utc))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wallet_spend_and_quota_burn_use_successful_points() {
        let now = DateTime::parse_from_rfc3339("2026-10-19T00:00:00Z")
            .expect("time")
            .with_timezone(&Utc);
        let balances = vec![
            BalanceRow {
                recorded_at: "2026-10-18T00:00:00Z".into(),
                currency: "CNY".into(),
                available: Some(100.0),
            },
            BalanceRow {
                recorded_at: "2026-10-19T00:00:00Z".into(),
                currency: "CNY".into(),
                available: Some(80.0),
            },
        ];
        let quotas = vec![
            QuotaRow {
                recorded_at: "2026-10-17T00:00:00Z".into(),
                window_id: "weekly".into(),
                label: "每周".into(),
                remaining_percent: Some(80.0),
                reset_at: Some("2026-10-21T00:00:00Z".into()),
            },
            QuotaRow {
                recorded_at: "2026-10-19T00:00:00Z".into(),
                window_id: "weekly".into(),
                label: "每周".into(),
                remaining_percent: Some(40.0),
                reset_at: Some("2026-10-21T00:00:00Z".into()),
            },
        ];
        let report = build(ProviderId::Deepseek, &balances, &quotas, now);
        assert_eq!(report.day.spend, Some(20.0));
        assert_eq!(report.day.delta, Some(-20.0));
        assert_eq!(report.day.average_daily_spend, Some(20.0));
        assert_eq!(report.day.estimated_exhaustion.as_deref(), Some("4.0 天后"));
        assert_eq!(report.quotas[0].burn_percent_per_day, Some(20.0));
        assert_eq!(
            report.quotas[0].estimated_exhaustion.as_deref(),
            Some("2.0 天后")
        );
    }

    fn time(value: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(value)
            .expect("time")
            .with_timezone(&Utc)
    }

    fn balance(at: &str, available: f64) -> BalanceRow {
        BalanceRow {
            recorded_at: at.into(),
            currency: "CNY".into(),
            available: Some(available),
        }
    }

    fn quota(at: &str, window_id: &str, label: &str, remaining_percent: f64) -> QuotaRow {
        QuotaRow {
            recorded_at: at.into(),
            window_id: window_id.into(),
            label: label.into(),
            remaining_percent: Some(remaining_percent),
            reset_at: None,
        }
    }

    #[test]
    fn stale_window_ids_from_earlier_snapshots_are_hidden() {
        let balances = vec![
            balance("2026-10-01T00:00:00Z", 10.0),
            balance("2026-10-02T00:00:00Z", 10.0),
        ];
        let quotas = vec![
            quota(
                "2026-10-01T00:00:00Z",
                "pack-0-glm-5-3-flash",
                "glm-5.3-flash",
                100.0,
            ),
            quota(
                "2026-10-02T00:00:00Z",
                "pack-42",
                "【企微专享】500万GLM-5.3-FlashX资源包",
                64.0,
            ),
        ];
        let report = build(
            ProviderId::Glm,
            &balances,
            &quotas,
            time("2026-10-03T00:00:00Z"),
        );
        assert_eq!(report.quotas.len(), 1);
        assert_eq!(report.quotas[0].window_id, "pack-42");
        assert_eq!(
            report.quotas[0].label,
            "【企微专享】500万GLM-5.3-FlashX资源包"
        );
        assert_eq!(report.quotas[0].remaining_percent, Some(64.0));
    }

    #[test]
    fn latest_window_id_appears_and_keeps_its_burn_history() {
        let balances = vec![
            balance("2026-10-01T00:00:00Z", 10.0),
            balance("2026-10-02T00:00:00Z", 10.0),
        ];
        let quotas = vec![
            quota(
                "2026-10-01T00:00:00Z",
                "pack-0-glm-5-3-flash",
                "旧包",
                100.0,
            ),
            quota(
                "2026-10-01T00:00:00Z",
                "pack-42",
                "500万GLM-5.3-FlashX资源包",
                80.0,
            ),
            quota(
                "2026-10-02T00:00:00Z",
                "pack-42",
                "500万GLM-5.3-FlashX资源包",
                40.0,
            ),
        ];
        let report = build(
            ProviderId::Glm,
            &balances,
            &quotas,
            time("2026-10-03T00:00:00Z"),
        );
        assert_eq!(report.quotas.len(), 1);
        assert_eq!(report.quotas[0].window_id, "pack-42");
        assert_eq!(report.quotas[0].remaining_percent, Some(40.0));
        assert_eq!(report.quotas[0].burn_percent_per_day, Some(40.0));
        assert_eq!(
            report.quotas[0].estimated_exhaustion.as_deref(),
            Some("24 小时后")
        );
    }

    #[test]
    fn stale_rows_are_hidden_when_latest_snapshot_has_no_windows() {
        // 最后一次刷新只写入了钱包（资源包全部过期/用完），额度历史里只剩旧 id 行。
        let balances = vec![
            balance("2026-10-01T00:00:00Z", 10.0),
            balance("2026-10-02T00:00:00Z", 9.5),
        ];
        let quotas = vec![quota(
            "2026-10-01T00:00:00Z",
            "pack-0-glm-5-3-flash",
            "旧包",
            100.0,
        )];
        let report = build(
            ProviderId::Glm,
            &balances,
            &quotas,
            time("2026-10-03T00:00:00Z"),
        );
        assert!(report.quotas.is_empty());
    }
}
