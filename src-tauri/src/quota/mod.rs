// Provider parsers and history calculations adapted from the user's AIQuotaCenter.
// Workbench owns lifecycle, storage paths, shared API credentials and IPC.
mod alerts;
pub(crate) mod cli;
mod database;
mod error;
mod health;
mod history;
mod logging;
pub(crate) mod model;
pub(crate) mod providers;
mod scheduler;
mod security;

use chrono::{DateTime, Utc};
use error::AppError;
use model::{AlertProvider, ProviderId, ProviderKind, ProviderOverview, ProviderStatus};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, SystemTime},
};
use tauri::{Emitter, Manager};
use zeroize::Zeroizing;

#[derive(Default)]
pub struct QuotaRuntime(Mutex<Option<Arc<Center>>>);
struct Center {
    db: Mutex<rusqlite::Connection>,
    vault: Mutex<security::Vault>,
    transport: Mutex<Option<Arc<providers::ReqwestTransport>>>,
    gates: BTreeMap<ProviderId, Mutex<()>>,
    schedule: Mutex<BTreeMap<ProviderId, RefreshSchedule>>,
}
#[derive(Default)]
struct RefreshSchedule {
    failures: u32,
    next: Option<DateTime<Utc>>,
    retry_on_login_after: Option<SystemTime>,
    network_retry: Option<scheduler::NetworkRetry>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum RefreshMode {
    Manual,
    Monitor,
    VisibleSubscription,
}

fn monitor_due(schedule: Option<&RefreshSchedule>, now: DateTime<Utc>) -> bool {
    schedule.is_none_or(|item| item.next.is_some_and(|next| next <= now))
}

fn login_changed(provider: ProviderId, schedule: Option<&RefreshSchedule>) -> bool {
    schedule
        .and_then(|entry| entry.retry_on_login_after)
        .is_some_and(|since| {
            cli::auth_path(provider)
                .and_then(|path| std::fs::metadata(path).ok())
                .and_then(|file| file.modified().ok())
                .is_some_and(|modified| modified > since)
        })
}

fn subscription_due(
    schedule: Option<&RefreshSchedule>,
    sample: Option<&str>,
    now: DateTime<Utc>,
) -> bool {
    if schedule.is_some_and(|item| item.failures > 0 || item.next.is_none()) {
        return monitor_due(schedule, now);
    }
    sample
        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
        .is_none_or(|value| now.signed_duration_since(value) >= chrono::Duration::minutes(1))
}

fn monitor_enabled(center: &Center, provider: ProviderId) -> Result<bool, AppError> {
    monitor_setting(&*lock(&center.db)?, provider)
}

fn monitor_setting(db: &rusqlite::Connection, provider: ProviderId) -> Result<bool, AppError> {
    Ok(database::setting(
        db,
        &format!("monitor_{}", provider.as_str()),
    )?
    .as_deref()
        == Some("true"))
}

fn network_retry_key(provider: ProviderId) -> String {
    format!("monitor_network_retry_{}", provider.as_str())
}

fn restore_network_retries(db: &rusqlite::Connection) -> Result<BTreeMap<ProviderId, RefreshSchedule>, AppError> {
    let mut schedule = BTreeMap::new();
    for provider in ProviderId::ALL {
        if let Some(retry) = database::setting(db, &network_retry_key(provider))?
            .and_then(|value| serde_json::from_str::<scheduler::NetworkRetry>(&value).ok())
            .filter(|retry| retry.streak > 0)
        {
            schedule.insert(provider, RefreshSchedule {
                failures: retry.streak,
                next: Some(retry.next),
                network_retry: Some(retry),
                ..Default::default()
            });
        }
    }
    Ok(schedule)
}

fn refresh_allowed(center: &Center, provider: ProviderId, mode: RefreshMode) -> Result<bool, AppError> {
    if mode == RefreshMode::Manual { Ok(true) } else { monitor_enabled(center, provider) }
}

fn quota_transport(center: &Center) -> Result<Arc<providers::ReqwestTransport>, AppError> {
    let mut slot = lock(&center.transport)?;
    if let Some(client) = slot.as_ref() {
        return Ok(Arc::clone(client));
    }
    let client = Arc::new(providers::ReqwestTransport::new()?);
    *slot = Some(Arc::clone(&client));
    Ok(client)
}

fn lock<T>(value: &Mutex<T>) -> Result<MutexGuard<'_, T>, AppError> {
    value
        .lock()
        .map_err(|_| AppError::internal("用量中心锁不可用"))
}
fn center(app: &tauri::AppHandle) -> Result<Arc<Center>, AppError> {
    let managed = app.state::<QuotaRuntime>();
    let mut slot = lock(&managed.0)?;
    if let Some(value) = slot.as_ref() {
        return Ok(value.clone());
    }
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_| AppError::internal("应用目录不可用"))?
        .join("usage-center");
    let db = database::open(&root.join("data.db"))?;
    db.busy_timeout(Duration::from_secs(3))?;
    let schedule = restore_network_retries(&db)?;
    let value = Arc::new(Center {
        db: Mutex::new(db),
        vault: Mutex::new(security::Vault::open(&root.join("secrets.dat"))?),
        transport: Mutex::new(None),
        gates: ProviderId::ALL
            .into_iter()
            .map(|p| (p, Mutex::new(())))
            .collect(),
        schedule: Mutex::new(schedule),
    });
    *slot = Some(value.clone());
    Ok(value)
}
pub fn start(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        if let Ok(center) = center(&app) {
            for provider in ProviderId::ALL {
                let enabled = monitor_enabled(&center, provider).unwrap_or(false);
                let due = lock(&center.schedule)
                    .map(|schedule| {
                        let entry = schedule.get(&provider);
                        monitor_due(entry, Utc::now()) || login_changed(provider, entry)
                    })
                    .unwrap_or(false);
                if enabled && due {
                    let app = app.clone();
                    let center = Arc::clone(&center);
                    drop(tauri::async_runtime::spawn_blocking(move || {
                        if let Err(error) = refresh(&app, &center, provider, RefreshMode::Monitor) {
                            if error.code != "BUSY" && schedule_monitor_retry(&center, provider) {
                                let _ = app.emit("quota-updated", provider.as_str());
                            }
                        }
                    }));
                }
            }
        }
        std::thread::sleep(Duration::from_secs(15));
    });
}

fn schedule_monitor_retry(center: &Center, provider: ProviderId) -> bool {
    if !monitor_enabled(center, provider).unwrap_or(false) {
        return false;
    }
    let Ok(mut schedule) = lock(&center.schedule) else {
        return false;
    };
    let now = Utc::now();
    let previous = schedule.get(&provider);
    if !monitor_due(previous, now) {
        return false;
    }
    let failures = previous.map_or(1, |entry| entry.failures.saturating_add(1));
    let network_retry = previous.and_then(|entry| entry.network_retry);
    let next = now + chrono::Duration::seconds(scheduler::backoff_seconds(failures) as i64);
    schedule.insert(
        provider,
        RefreshSchedule {
            failures,
            next: Some(next),
            network_retry,
            ..Default::default()
        },
    );
    true
}
#[derive(PartialEq)]
struct SharedCredential {
    endpoint: String,
    secret: Zeroizing<String>,
}

fn shared_key(
    app: &tauri::AppHandle,
    provider: ProviderId,
) -> Result<Option<SharedCredential>, AppError> {
    if provider.kind() != ProviderKind::ApiKey {
        return Ok(None);
    }
    let configured = crate::llm_providers::configured(app, provider.as_str())
        .map_err(|_| AppError::internal("共用API配置读取失败"))?;
    if !configured {
        return Ok(None);
    }
    crate::llm_providers::connection(app, provider.as_str())
        .map(|(endpoint, key)| {
            Some(SharedCredential {
                endpoint,
                secret: Zeroizing::new(key),
            })
        })
        .map_err(|_| AppError::internal("共用API密钥读取失败，请重新保存"))
}
fn extra_key(center: &Center, slot: &str) -> Result<Option<Zeroizing<String>>, AppError> {
    let vault = lock(&center.vault)?;
    if !vault.is_configured_slot(slot) {
        return Ok(None);
    }
    let bytes = Zeroizing::new(vault.reveal_slot(slot)?);
    Ok(Some(Zeroizing::new(
        std::str::from_utf8(&bytes)
            .map_err(|_| AppError::internal("凭据编码错误"))?
            .to_string(),
    )))
}
fn overview(
    app: &tauri::AppHandle,
    center: &Center,
    provider: ProviderId,
) -> Result<ProviderOverview, AppError> {
    let mut snapshot = database::latest_snapshot(&*lock(&center.db)?, provider)?
        .unwrap_or_else(|| providers::shell_snapshot(provider));
    snapshot.display_name = provider.display_name().into();
    if provider == ProviderId::Codex {
        if let Some(error) = &mut snapshot.error {
            error.message = error.message.replace("Codex", provider.display_name());
        }
    }
    let vault = lock(&center.vault)?;
    Ok(ProviderOverview {
        provider,
        display_name: provider.display_name().into(),
        kind: provider.kind(),
        credential_configured: provider.stores_api_key()
            && crate::llm_providers::configured(app, provider.as_str()).unwrap_or(false),
        coding_configured: (provider == ProviderId::Glm)
            .then(|| vault.is_configured_slot(security::GLM_CODING_SLOT)),
        coding_region: (provider == ProviderId::Glm).then(|| vault.glm_coding_region()),
        account_configured: (provider == ProviderId::Qwen)
            .then(|| vault.is_configured_slot(security::QWEN_ACCOUNT_SLOT)),
        health: health::classify(&snapshot),
        snapshot,
    })
}
fn refresh(
    app: &tauri::AppHandle,
    center: &Center,
    provider: ProviderId,
    mode: RefreshMode,
) -> Result<(), AppError> {
    let _gate = center.gates[&provider]
        .try_lock()
        .map_err(|_| AppError::new("BUSY", "该服务商正在刷新，请稍后"))?;
    if !refresh_allowed(center, provider, mode)? {
        return Ok(());
    }
    let cache = database::latest_snapshot(&*lock(&center.db)?, provider)?;
    if mode != RefreshMode::Manual {
        let schedule = lock(&center.schedule)?;
        let entry = schedule.get(&provider);
        let now = Utc::now();
        let due = match mode {
            RefreshMode::VisibleSubscription => subscription_due(
                entry,
                cache.as_ref().and_then(|snapshot| snapshot.last_updated.as_deref()),
                now,
            ),
            _ => monitor_due(entry, now),
        };
        if !due && !login_changed(provider, entry) {
            return Ok(());
        }
    }
    let started = SystemTime::now();
    let key = shared_key(app, provider)?;
    let client = quota_transport(center)?;
    let transport = client.as_ref();
    let secret = key.as_ref().map(|credential| credential.secret.as_str());
    let mut outcome = match provider {
        ProviderId::Codex => providers::fetch_codex(transport, cache.as_ref()),
        ProviderId::Grok => providers::fetch_grok(transport),
        ProviderId::Glm => {
            let coding = extra_key(center, security::GLM_CODING_SLOT)?;
            let coding_region = lock(&center.vault)?.glm_coding_region();
            providers::fetch_glm(
                transport,
                key.as_ref().map(|credential| {
                    (
                        crate::llm_providers::GlmRegion::from_endpoint(&credential.endpoint),
                        credential.secret.as_str(),
                    )
                }),
                coding.as_ref().map(|key| (coding_region, key.as_str())),
            )
        }
        ProviderId::Qwen => {
            let account = extra_key(center, security::QWEN_ACCOUNT_SLOT)?;
            let pair = account.as_deref().and_then(|s| s.split_once('\n'));
            providers::fetch_qwen(transport, secret, pair)
        }
        _ => match key.as_ref() {
            None => providers::common_not_configured(provider),
            Some(credential) => {
                let region = if credential.endpoint.starts_with("https://api.moonshot.ai/") {
                    "GLOBAL"
                } else {
                    "CN"
                };
                providers::fetch_api(provider, transport, &credential.secret, Some(region))
            }
        },
    };
    // Reject old-account results if Chat's shared key changed during the HTTP request.
    if key != shared_key(app, provider)? {
        return Err(AppError::new("STALE_CREDENTIAL", "凭据已变化，请重新刷新"));
    }
    if logging::assert_no_secrets(&serde_json::to_string(&outcome.snapshot)?).is_err() {
        outcome = providers::rejected_secret(provider);
    }
    let success = outcome.snapshot.status == ProviderStatus::Ok;
    let network_failure = !success && (outcome.timed_out
        || matches!(outcome.http_status, Some(408 | 504))
        || outcome.snapshot.error.as_ref().is_some_and(|error| {
            error.retryable && matches!(error.code.as_str(), "NETWORK" | "TIMEOUT")
        }));
    let now = Utc::now();
    let (failures, previous_network) = {
        let schedules = lock(&center.schedule)?;
        let previous = schedules.get(&provider);
        let failures = if success { 0 } else { previous.map_or(1, |item| item.failures.saturating_add(1)) };
        (failures, previous.and_then(|item| item.network_retry))
    };
    let network_retry = network_failure.then(|| scheduler::NetworkRetry::after_failure(previous_network, now));
    if !success {
        // Do not persist snippets of failed upstream responses.
        outcome.snapshot.debug_note = None;
        outcome.snapshot.last_updated = None;
    }
    if !success {
        if let Some(old) = cache.filter(|s| s.last_updated.is_some()) {
            outcome.snapshot.monetary_balances = old.monetary_balances;
            outcome.snapshot.quota_windows = old.quota_windows;
            if outcome.snapshot.error.as_ref().is_some_and(|e| e.retryable) {
                outcome.snapshot.subscription_resets = old.subscription_resets;
            }
            outcome.snapshot.last_updated = old.last_updated;
            outcome.snapshot.plan = old.plan;
            outcome.snapshot.source = model::SnapshotSource::LocalCache;
        }
    }
    let mut messages = Vec::new();
    {
        let db = lock(&center.db)?;
        database::record_snapshot(&db, &outcome.snapshot, success)?;
        if let Some(retry) = network_retry {
            database::set_setting(&db, &network_retry_key(provider), &serde_json::to_string(&retry)?)?;
            if mode != RefreshMode::Manual && monitor_setting(&db, provider).unwrap_or(false) {
                messages.extend(alerts::record_network_notice(&db, provider, now).unwrap_or_default());
            }
        } else if previous_network.is_some() {
            database::remove_setting(&db, &network_retry_key(provider))?;
        }
        if success {
            let rules = database::list_alert_rules(&db)?;
            let fired = alerts::collect(&rules, &outcome.snapshot, Utc::now(), |id| {
                database::latest_alert_time(&db, id)
                    .ok()
                    .flatten()
                    .and_then(|s| DateTime::parse_from_rfc3339(&s).ok())
                    .map(|v| v.with_timezone(&Utc))
            });
            for event in fired {
                database::insert_alert_event(
                    &db,
                    &event.rule_id,
                    AlertProvider::Remote(provider),
                    &event.metric,
                    &event.message,
                )?;
                messages.push(event.message);
            }
        }
    }
    let next = if let Some(retry) = network_retry {
        Some(retry.next)
    } else if !success
        && outcome
            .snapshot
            .error
            .as_ref()
            .is_some_and(|e| !e.retryable)
    {
        None
    } else {
        match scheduler::decide(scheduler::RefreshInput {
            manual: false,
            danger: matches!(
                health::classify(&outcome.snapshot),
                model::Health::Warning | model::Health::Critical
            ),
            http_status: outcome.http_status,
            retry_after_secs: outcome.retry_after_secs,
            failure_count: failures,
            schema_error: outcome.schema_error,
        }) {
            scheduler::RefreshDecision::AfterSeconds(seconds) => i64::try_from(seconds)
                .ok()
                .and_then(chrono::Duration::try_seconds)
                .and_then(|delay| now.checked_add_signed(delay)),
            _ => None,
        }
    };
    let retry_on_login_after = if next.is_none() && provider.kind() == ProviderKind::Cli
        && outcome.snapshot.error.as_ref().is_some_and(|error| {
            matches!(error.code.as_str(), "AUTH_EXPIRED" | "CLI_SIGNED_OUT" | "CLI_MISSING")
        })
    {
        Some(started)
    } else {
        None
    };
    lock(&center.schedule)?.insert(provider, RefreshSchedule { failures, next, retry_on_login_after, network_retry });
    let _ = app.emit("quota-updated", provider.as_str());
    for message in messages {
        notify(app, message);
    }
    Ok(())
}

fn notify(app: &tauri::AppHandle, message: String) {
    use tauri_plugin_notification::NotificationExt;
    let _ = app.notification().builder().title("用量中心提醒").body(message).show();
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CenterData {
    providers: Vec<ProviderOverview>,
    rules: Vec<model::AlertRule>,
    events: Vec<model::AlertEvent>,
    monitors: BTreeMap<String, bool>,
    next_refresh: BTreeMap<String, Option<String>>,
    network_backoff: Vec<ProviderId>,
}
fn data(app: &tauri::AppHandle) -> Result<CenterData, AppError> {
    let center = center(app)?;
    let providers = ProviderId::ALL
        .into_iter()
        .map(|p| overview(app, &center, p))
        .collect::<Result<_, _>>()?;
    let db = lock(&center.db)?;
    let rules = database::list_alert_rules(&db)?
        .into_iter()
        .filter(|rule| matches!(rule.provider, AlertProvider::Remote(_)))
        .collect();
    let events = database::list_alert_events(&db, 100)?;
    let monitors = ProviderId::ALL
        .into_iter()
        .map(|p| {
            Ok((
                p.as_str().into(),
                database::setting(&db, &format!("monitor_{}", p.as_str()))?.as_deref()
                    == Some("true"),
            ))
        })
        .collect::<Result<_, AppError>>()?;
    drop(db);
    let schedule = lock(&center.schedule)?;
    let next_refresh = schedule
        .iter()
        .map(|(p, item)| (p.as_str().into(), item.next.map(|v| v.to_rfc3339())))
        .collect();
    let network_backoff = schedule.iter().filter_map(|(provider, entry)| entry.network_retry.map(|_| *provider)).collect();
    Ok(CenterData {
        providers,
        rules,
        events,
        monitors,
        next_refresh,
        network_backoff,
    })
}
#[tauri::command]
pub async fn quota_history(
    app: tauri::AppHandle,
    provider: String,
) -> Result<model::HistoryReport, AppError> {
    let provider = ProviderId::parse(&provider)?;
    tauri::async_runtime::spawn_blocking(move || {
        let center = center(&app)?;
        let now = Utc::now();
        let since =
            (now - chrono::Duration::days(31)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let (balances, quotas) = {
            let db = lock(&center.db)?;
            (
                database::balance_points(&db, provider, &since)?,
                database::quota_points(&db, provider, &since)?,
            )
        };
        let mut report = history::build(provider, &balances, &quotas, now);
        let step = report.series.len().div_ceil(360).max(1);
        if step > 1 {
            let last = report.series.pop();
            report.series = report
                .series
                .into_iter()
                .step_by(step)
                .chain(last)
                .collect();
        }
        Ok(report)
    })
    .await
    .map_err(|_| AppError::internal("历史读取任务失败"))?
}
#[tauri::command]
pub async fn quota_overview(app: tauri::AppHandle) -> Result<CenterData, AppError> {
    tauri::async_runtime::spawn_blocking(move || data(&app))
        .await
        .map_err(|_| AppError::internal("读取任务失败"))?
}
#[tauri::command]
pub async fn quota_refresh(app: tauri::AppHandle, provider: String) -> Result<(), AppError> {
    let provider = ProviderId::parse(&provider)?;
    tauri::async_runtime::spawn_blocking(move || {
        refresh(&app, &*center(&app)?, provider, RefreshMode::Manual)
    })
    .await
    .map_err(|_| AppError::internal("刷新任务失败"))?
}
#[tauri::command]
pub async fn quota_refresh_visible_subscription(
    app: tauri::AppHandle,
    provider: String,
) -> Result<(), AppError> {
    let provider = ProviderId::parse(&provider)?;
    if !matches!(provider, ProviderId::Codex | ProviderId::Grok | ProviderId::Glm) {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let center = center(&app)?;
        match refresh(&app, &center, provider, RefreshMode::VisibleSubscription) {
            Err(error) if error.code == "BUSY" => Ok(()),
            Err(error) => {
                if schedule_monitor_retry(&center, provider) {
                    let _ = app.emit("quota-updated", provider.as_str());
                }
                Err(error)
            }
            Ok(()) => Ok(()),
        }
    })
    .await
    .map_err(|_| AppError::internal("刷新订阅任务失败"))?
}
#[tauri::command]
pub async fn quota_monitor(
    app: tauri::AppHandle,
    provider: String,
    enabled: bool,
) -> Result<(), AppError> {
    let provider = ProviderId::parse(&provider)?;
    tauri::async_runtime::spawn_blocking(move || {
        let c = center(&app)?;
        let key = format!("monitor_{}", provider.as_str());
        let db = lock(&c.db)?;
        let was_enabled = database::setting(&db, &key)?.as_deref() == Some("true");
        if was_enabled != enabled {
            database::set_setting(&db, &key, if enabled { "true" } else { "false" })?;
            if enabled {
                let mut schedule = lock(&c.schedule)?;
                if schedule
                    .get(&provider)
                    .is_some_and(|entry| entry.next.is_none())
                {
                    schedule.remove(&provider);
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|_| AppError::internal("设置任务失败"))?
}
#[tauri::command]
pub async fn quota_credential(
    app: tauri::AppHandle,
    provider: String,
    slot: String,
    secret: Option<String>,
    region: Option<crate::llm_providers::GlmRegion>,
) -> Result<(), AppError> {
    let provider = ProviderId::parse(&provider)?;
    if !matches!(
        (provider, slot.as_str()),
        (ProviderId::Glm, "coding") | (ProviderId::Qwen, "account")
    ) {
        return Err(AppError::new(
            "SHARED_KEY",
            "普通API Key请在共用服务商配置中管理",
        ));
    }
    let secret = secret.map(Zeroizing::new);
    tauri::async_runtime::spawn_blocking(move || {
        let c = center(&app)?;
        let _gate = c.gates[&provider]
            .lock()
            .map_err(|_| AppError::internal("服务商锁不可用"))?;
        let mut vault = lock(&c.vault)?;
        let mut next = vault.clone();
        if let Some(value) = secret {
            let region = (provider == ProviderId::Glm)
                .then(|| region.unwrap_or_else(|| vault.glm_coding_region()));
            next.set_named_with_region(provider, Some(&slot), &value, region)?
        } else {
            next.delete_named(provider, Some(&slot))?
        }
        *vault = next;
        let mut schedule = lock(&c.schedule)?;
        if schedule.get(&provider).is_some_and(|entry| entry.network_retry.is_none()) {
            schedule.remove(&provider);
        }
        Ok(())
    })
    .await
    .map_err(|_| AppError::internal("凭据保存任务失败"))?
}
#[tauri::command]
pub async fn quota_rule(
    app: tauri::AppHandle,
    id: String,
    threshold: f64,
    enabled: bool,
) -> Result<(), AppError> {
    if !threshold.is_finite() || threshold < 0.0 {
        return Err(AppError::new("BAD_THRESHOLD", "请输入不小于0的有效阈值"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let c = center(&app)?;
        let db = lock(&c.db)?;
        let rule = database::list_alert_rules(&db)?
            .into_iter()
            .find(|r| r.id == id && matches!(r.provider, AlertProvider::Remote(_)))
            .ok_or_else(|| AppError::new("RULE", "规则不存在"))?;
        if rule.metric.contains("percent") && threshold > 100.0 {
            return Err(AppError::new("BAD_THRESHOLD", "百分比不能大于100"));
        }
        database::update_alert_rule(&db, &id, threshold, enabled)
    })
    .await
    .map_err(|_| AppError::internal("规则保存失败"))?
}

#[cfg(test)]
mod monitoring_tests {
    use super::*;

    #[test]
    fn network_retry_survives_restart_and_blocks_both_automatic_paths() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("quota.db");
        let provider = ProviderId::Codex;
        let now = Utc::now();
        let retry = scheduler::NetworkRetry::after_failure(None, now);
        {
            let db = database::open(&path).unwrap();
            database::set_setting(&db, &network_retry_key(provider), &serde_json::to_string(&retry).unwrap()).unwrap();
        }
        let db = database::open(&path).unwrap();
        let restored = restore_network_retries(&db).unwrap();
        let paused = restored.get(&provider);
        assert_eq!(paused.unwrap().network_retry, Some(retry));
        assert!(!monitor_due(paused, retry.next - chrono::Duration::seconds(1)));
        assert!(!subscription_due(paused, None, retry.next - chrono::Duration::seconds(1)));
        assert!(monitor_due(paused, retry.next));
        assert!(subscription_due(paused, None, retry.next));
        assert!(monitor_due(restored.get(&ProviderId::Kimi), now));
        database::remove_setting(&db, &network_retry_key(provider)).unwrap();
        assert!(restore_network_retries(&db).unwrap().is_empty());
    }

    #[test]
    fn refresh_modes_share_the_persisted_monitor_switch() {
        let dir = tempfile::tempdir().unwrap();
        let db = rusqlite::Connection::open_in_memory().unwrap();
        database::migrate(&db).unwrap();
        let center = Center {
            db: Mutex::new(db),
            vault: Mutex::new(security::Vault::open(&dir.path().join("secrets.dat")).unwrap()),
            transport: Mutex::new(None), gates: BTreeMap::new(), schedule: Mutex::new(BTreeMap::new()),
        };
        let provider = ProviderId::Codex;
        assert!(refresh_allowed(&center, provider, RefreshMode::Manual).unwrap());
        for mode in [RefreshMode::Monitor, RefreshMode::VisibleSubscription] {
            assert!(!refresh_allowed(&center, provider, mode).unwrap());
            database::set_setting(&lock(&center.db).unwrap(), "monitor_codex", "true").unwrap();
            assert!(refresh_allowed(&center, provider, mode).unwrap());
            assert!(!refresh_allowed(&center, ProviderId::Grok, mode).unwrap());
            database::set_setting(&lock(&center.db).unwrap(), "monitor_codex", "false").unwrap();
            assert!(!refresh_allowed(&center, provider, mode).unwrap());
        }
    }

    #[test]
    fn background_refresh_skips_future_and_paused_schedules() {
        let now = Utc::now();
        let paused = RefreshSchedule {
            failures: 1,
            next: None,
            ..Default::default()
        };
        let scheduled = RefreshSchedule {
            failures: 0,
            next: Some(now + chrono::Duration::seconds(60)),
            ..Default::default()
        };
        assert!(monitor_due(None, now));
        assert!(!monitor_due(Some(&paused), now));
        assert!(!monitor_due(Some(&scheduled), now));
        assert!(monitor_due(
            Some(&scheduled),
            now + chrono::Duration::seconds(60)
        ));
    }

    #[test]
    fn visible_subscription_refreshes_stale_data_and_respects_failure_backoff() {
        let now = Utc::now();
        let recent = (now - chrono::Duration::seconds(15)).to_rfc3339();
        let old = (now - chrono::Duration::minutes(1)).to_rfc3339();
        let next = now + chrono::Duration::minutes(5);
        let scheduled = RefreshSchedule { next: Some(next), ..Default::default() };
        let failed = RefreshSchedule { failures: 1, next: Some(next), ..Default::default() };
        let paused = RefreshSchedule { failures: 1, ..Default::default() };
        assert!(subscription_due(None, None, now));
        assert!(!subscription_due(Some(&scheduled), Some(&recent), now));
        assert!(subscription_due(Some(&scheduled), Some(&old), now));
        assert!(!subscription_due(Some(&failed), Some(&old), now));
        assert!(subscription_due(Some(&failed), Some(&old), next));
        assert!(!subscription_due(Some(&paused), None, now));
    }
}
