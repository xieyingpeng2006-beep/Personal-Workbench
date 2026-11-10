// Provider parsers and history calculations adapted from the user's AIQuotaCenter.
// Workbench owns lifecycle, storage paths, shared API credentials and IPC.
mod alerts;
pub(crate) mod cli;
mod database;
mod error;
mod health;
mod history;
mod logging;
mod model;
mod providers;
mod scheduler;
mod security;

use chrono::{DateTime, Utc};
use error::AppError;
use model::{ProviderId, ProviderKind, ProviderOverview, ProviderStatus};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};
use tauri::{Emitter, Manager};
use zeroize::Zeroizing;

#[derive(Default)]
pub struct QuotaRuntime(Mutex<Option<Arc<Center>>>);
struct Center {
    db: Mutex<rusqlite::Connection>,
    vault: Mutex<security::Vault>,
    gates: BTreeMap<ProviderId, Mutex<()>>,
    schedule: Mutex<BTreeMap<ProviderId, RefreshSchedule>>,
}
struct RefreshSchedule {
    failures: u32,
    next: Option<DateTime<Utc>>,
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
    let value = Arc::new(Center {
        db: Mutex::new(db),
        vault: Mutex::new(security::Vault::open(&root.join("secrets.dat"))?),
        gates: ProviderId::ALL
            .into_iter()
            .map(|p| (p, Mutex::new(())))
            .collect(),
        schedule: Mutex::new(BTreeMap::new()),
    });
    *slot = Some(value.clone());
    Ok(value)
}
pub fn start(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        if let Ok(center) = center(&app) {
            for provider in ProviderId::ALL {
                let enabled = lock(&center.db)
                    .and_then(|db| {
                        database::setting(&db, &format!("monitor_{}", provider.as_str()))
                    })
                    .ok()
                    .flatten()
                    .as_deref()
                    == Some("true");
                let due = lock(&center.schedule)
                    .map(|s| {
                        s.get(&provider)
                            .map(|item| item.next.is_some_and(|t| t <= Utc::now()))
                            .unwrap_or(true)
                    })
                    .unwrap_or(false);
                if enabled && due {
                    if let Err(error) = refresh(&app, &center, provider, false) {
                        if error.code != "BUSY" {
                            if let Ok(mut schedule) = lock(&center.schedule) {
                                schedule.insert(
                                    provider,
                                    RefreshSchedule {
                                        failures: 1,
                                        next: Some(Utc::now() + chrono::Duration::minutes(1)),
                                    },
                                );
                            }
                        }
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_secs(15));
    });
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
    let snapshot = database::latest_snapshot(&*lock(&center.db)?, provider)?
        .unwrap_or_else(|| providers::shell_snapshot(provider));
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
    manual: bool,
) -> Result<(), AppError> {
    let _gate = center.gates[&provider]
        .try_lock()
        .map_err(|_| AppError::new("BUSY", "该服务商正在刷新，请稍后"))?;
    if !manual {
        let db = lock(&center.db)?;
        if database::setting(&db, &format!("monitor_{}", provider.as_str()))?.as_deref()
            != Some("true")
        {
            return Ok(());
        }
    }
    let cache = database::latest_snapshot(&*lock(&center.db)?, provider)?;
    let key = shared_key(app, provider)?;
    let transport = providers::ReqwestTransport::new()?;
    let secret = key.as_ref().map(|credential| credential.secret.as_str());
    let mut outcome = match provider {
        ProviderId::Codex => providers::fetch_codex(&transport, cache.as_ref()),
        ProviderId::Grok => providers::fetch_grok(&transport),
        ProviderId::Glm => {
            let coding = extra_key(center, security::GLM_CODING_SLOT)?;
            let coding_region = lock(&center.vault)?.glm_coding_region();
            providers::fetch_glm(
                &transport,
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
            providers::fetch_qwen(&transport, secret, pair)
        }
        _ => match key.as_ref() {
            None => providers::common_not_configured(provider),
            Some(credential) => {
                let region = if credential.endpoint.starts_with("https://api.moonshot.ai/") {
                    "GLOBAL"
                } else {
                    "CN"
                };
                providers::fetch_api(provider, &transport, &credential.secret, Some(region))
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
    if !success {
        // Do not persist snippets of failed upstream responses.
        outcome.snapshot.debug_note = None;
        outcome.snapshot.last_updated = None;
    }
    if !success {
        if let Some(old) = cache.filter(|s| s.last_updated.is_some()) {
            outcome.snapshot.monetary_balances = old.monetary_balances;
            outcome.snapshot.quota_windows = old.quota_windows;
            outcome.snapshot.last_updated = old.last_updated;
            outcome.snapshot.plan = old.plan;
            outcome.snapshot.source = model::SnapshotSource::LocalCache;
        }
    }
    let mut messages = Vec::new();
    {
        let db = lock(&center.db)?;
        database::record_snapshot(&db, &outcome.snapshot, success)?;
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
                    provider,
                    &event.metric,
                    &event.message,
                )?;
                messages.push(event.message);
            }
        }
    }
    let mut schedules = lock(&center.schedule)?;
    let failures = if success {
        0
    } else {
        schedules
            .get(&provider)
            .map(|v| v.failures)
            .unwrap_or(0)
            .saturating_add(1)
    };
    let next = if !success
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
            timed_out: outcome.timed_out,
        }) {
            scheduler::RefreshDecision::AfterSeconds(seconds) => i64::try_from(seconds)
                .ok()
                .and_then(chrono::Duration::try_seconds)
                .and_then(|delay| Utc::now().checked_add_signed(delay)),
            _ => None,
        }
    };
    schedules.insert(provider, RefreshSchedule { failures, next });
    drop(schedules);
    let _ = app.emit("quota-updated", provider.as_str());
    for message in messages {
        use tauri_plugin_notification::NotificationExt;
        let _ = app
            .notification()
            .builder()
            .title("用量中心提醒")
            .body(message)
            .show();
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CenterData {
    providers: Vec<ProviderOverview>,
    rules: Vec<model::AlertRule>,
    events: Vec<model::AlertEvent>,
    monitors: BTreeMap<String, bool>,
    next_refresh: BTreeMap<String, Option<String>>,
}
fn data(app: &tauri::AppHandle) -> Result<CenterData, AppError> {
    let center = center(app)?;
    let providers = ProviderId::ALL
        .into_iter()
        .map(|p| overview(app, &center, p))
        .collect::<Result<_, _>>()?;
    let db = lock(&center.db)?;
    let rules = database::list_alert_rules(&db)?;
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
    let next_refresh = lock(&center.schedule)?
        .iter()
        .map(|(p, item)| (p.as_str().into(), item.next.map(|v| v.to_rfc3339())))
        .collect();
    Ok(CenterData {
        providers,
        rules,
        events,
        monitors,
        next_refresh,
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
    tauri::async_runtime::spawn_blocking(move || refresh(&app, &*center(&app)?, provider, true))
        .await
        .map_err(|_| AppError::internal("刷新任务失败"))?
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
        database::set_setting(
            &*lock(&c.db)?,
            &format!("monitor_{}", provider.as_str()),
            if enabled { "true" } else { "false" },
        )?;
        lock(&c.schedule)?.remove(&provider);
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
        lock(&c.schedule)?.remove(&provider);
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
            .find(|r| r.id == id)
            .ok_or_else(|| AppError::new("RULE", "规则不存在"))?;
        if rule.metric.contains("percent") && threshold > 100.0 {
            return Err(AppError::new("BAD_THRESHOLD", "百分比不能大于100"));
        }
        database::update_alert_rule(&db, &id, threshold, enabled)
    })
    .await
    .map_err(|_| AppError::internal("规则保存失败"))?
}
