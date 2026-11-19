use std::path::Path;

use rusqlite::{params, Connection};

use crate::quota::error::AppError;
use crate::quota::logging::assert_no_secrets;
use crate::quota::model::{
    AlertEvent, AlertOperator, AlertProvider, AlertRule, ProviderId, ProviderSnapshot,
    LEDGER_TOKEN_METRIC,
};

pub const SCHEMA_VERSION: i64 = 3;

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT,
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    source TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS balance_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT,
    provider TEXT NOT NULL,
    currency TEXT NOT NULL,
    available REAL,
    cash REAL,
    granted REAL,
    voucher REAL,
    recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quota_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT,
    provider TEXT NOT NULL,
    window_id TEXT NOT NULL,
    label TEXT NOT NULL,
    used_percent REAL,
    remaining_percent REAL,
    used REAL,
    limit_value REAL,
    window_minutes INTEGER,
    reset_at TEXT,
    recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_rules (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    metric TEXT NOT NULL,
    operator TEXT NOT NULL,
    threshold REAL NOT NULL,
    cooldown_minutes INTEGER NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id TEXT,
    provider TEXT NOT NULL,
    metric TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS provider_snapshot_latest ON provider_snapshots (provider, id);
CREATE INDEX IF NOT EXISTS balance_history_time ON balance_history (provider, recorded_at);
CREATE INDEX IF NOT EXISTS quota_history_time ON quota_history (provider, recorded_at);
CREATE INDEX IF NOT EXISTS alert_event_rule_latest ON alert_events (rule_id, id);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"#;

pub fn open(path: &Path) -> Result<Connection, AppError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let connection = Connection::open(path)?;
    connection.pragma_update(None, "foreign_keys", "ON")?;
    connection.pragma_update(None, "journal_mode", "WAL")?;
    migrate(&connection)?;
    Ok(connection)
}

pub fn migrate(connection: &Connection) -> Result<(), AppError> {
    connection.execute_batch(SCHEMA)?;
    let tx =
        rusqlite::Transaction::new_unchecked(connection, rusqlite::TransactionBehavior::Immediate)?;
    let applied: i64 = tx.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |row| row.get(0),
    )?;
    let now = timestamp();
    if applied < 1 {
        seed_alert_rules(&tx, &now)?;
        tx.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?1)",
            [&now],
        )?;
    }
    if applied < 2 {
        for (id, provider) in [
            ("gemini-local-tokens", "gemini"),
            ("custom-local-tokens", "custom"),
        ] {
            tx.execute(
                "INSERT INTO alert_rules
                    (id, provider, metric, operator, threshold, cooldown_minutes, enabled, created_at, updated_at)
                 VALUES (?1, ?2, ?3, 'gte', 100000, 30, 0, ?4, ?4)",
                params![id, provider, LEDGER_TOKEN_METRIC, now],
            )?;
        }
        tx.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?1)",
            [&now],
        )?;
    }
    if applied < SCHEMA_VERSION {
        tx.execute(
            "INSERT INTO alert_rules
                (id, provider, metric, operator, threshold, cooldown_minutes, enabled, created_at, updated_at)
             VALUES ('glm-balance', 'glm', 'balance.available', 'lt', 20, 30, 0, ?1, ?1)",
            [&now],
        )?;
        tx.execute(
            "UPDATE alert_rules SET metric = 'quota.subscription.remaining_percent' WHERE id = 'grok-credits'",
            [],
        )?;
        tx.execute(
            "INSERT INTO alert_rules
                (id, provider, metric, operator, threshold, cooldown_minutes, enabled, created_at, updated_at)
             SELECT id || '-usd', provider, 'balance.available.USD', operator, threshold, cooldown_minutes,
                    enabled, created_at, updated_at FROM alert_rules WHERE metric = 'balance.available'",
            [],
        )?;
        tx.execute(
            "UPDATE alert_rules SET metric = 'balance.available.CNY' WHERE metric = 'balance.available'",
            [],
        )?;
        tx.execute(
            "UPDATE alert_rules SET enabled = 0 WHERE metric = ?1",
            [LEDGER_TOKEN_METRIC],
        )?;
        tx.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, ?2)",
            params![SCHEMA_VERSION, now],
        )?;
    }
    Ok(tx.commit()?)
}

fn seed_alert_rules(connection: &Connection, now: &str) -> Result<(), AppError> {
    let rules = [
        (
            "deepseek-balance",
            "deepseek",
            "balance.available",
            "lt",
            20.0,
            30,
        ),
        ("kimi-balance", "kimi", "balance.available", "lt", 20.0, 30),
        ("qwen-balance", "qwen", "balance.available", "lt", 20.0, 30),
        (
            "glm-weekly",
            "glm",
            "quota.weekly.remaining_percent",
            "lt",
            10.0,
            30,
        ),
        (
            "codex-weekly",
            "codex",
            "quota.weekly.remaining_percent",
            "lt",
            15.0,
            30,
        ),
        (
            "grok-credits",
            "grok",
            "quota.credits.remaining_percent",
            "lt",
            15.0,
            30,
        ),
    ];
    for (id, provider, metric, operator, threshold, cooldown) in rules {
        connection.execute(
            "INSERT INTO alert_rules
                (id, provider, metric, operator, threshold, cooldown_minutes, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7)",
            params![id, provider, metric, operator, threshold, cooldown, now],
        )?;
    }
    Ok(())
}

#[cfg(test)]
fn schema_version(connection: &Connection) -> Result<i64, AppError> {
    connection
        .query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |row| row.get(0),
        )
        .map_err(AppError::from)
}

pub fn setting(connection: &Connection, key: &str) -> Result<Option<String>, AppError> {
    let mut statement = connection.prepare("SELECT value FROM settings WHERE key = ?1")?;
    let mut rows = statement.query([key])?;
    if let Some(row) = rows.next()? {
        Ok(Some(row.get(0)?))
    } else {
        Ok(None)
    }
}

pub fn list_alert_rules(connection: &Connection) -> Result<Vec<AlertRule>, AppError> {
    let mut statement = connection.prepare(
        "SELECT id, provider, metric, operator, threshold, cooldown_minutes, enabled
         FROM alert_rules
         ORDER BY provider, id",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, f64>(4)?,
            row.get::<_, i64>(5)?,
            row.get::<_, i64>(6)?,
        ))
    })?;
    let mut rules = Vec::new();
    for row in rows {
        let (id, provider, metric, operator, threshold, cooldown, enabled) = row?;
        rules.push(AlertRule {
            id,
            provider: AlertProvider::parse(&provider)?,
            metric,
            operator: AlertOperator::parse(&operator)?,
            threshold,
            cooldown_minutes: u32::try_from(cooldown).unwrap_or(0),
            enabled: enabled != 0,
        });
    }
    Ok(rules)
}

#[cfg(test)]
fn insert_snapshot_payload(
    connection: &Connection,
    account_id: Option<&str>,
    provider: ProviderId,
    status: &str,
    source: &str,
    payload_json: &str,
) -> Result<(), AppError> {
    assert_no_secrets(payload_json)?;
    connection.execute(
        "INSERT INTO provider_snapshots (account_id, provider, status, source, payload_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            account_id,
            provider.as_str(),
            status,
            source,
            payload_json,
            timestamp()
        ],
    )?;
    Ok(())
}

fn timestamp() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub fn set_setting(connection: &Connection, key: &str, value: &str) -> Result<(), AppError> {
    connection.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, timestamp()],
    )?;
    Ok(())
}

pub fn remove_setting(connection: &Connection, key: &str) -> Result<(), AppError> {
    connection.execute("DELETE FROM settings WHERE key = ?1", [key])?;
    Ok(())
}

pub fn record_snapshot(
    connection: &Connection,
    snapshot: &ProviderSnapshot,
    write_history: bool,
) -> Result<(), AppError> {
    let payload = serde_json::to_string(snapshot)?;
    assert_no_secrets(&payload)?;
    let status = enum_label(&snapshot.status)?;
    let source = enum_label(&snapshot.source)?;
    let when = snapshot.last_updated.clone().unwrap_or_else(timestamp);
    let tx = connection.unchecked_transaction()?;
    // The provider row is a cache. Trend samples are stored separately.
    tx.execute(
        "DELETE FROM provider_snapshots WHERE provider = ?1",
        [snapshot.provider.as_str()],
    )?;
    tx.execute(
        "INSERT INTO provider_snapshots (account_id, provider, status, source, payload_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![snapshot.account_id, snapshot.provider.as_str(), status, source, payload, when],
    )?;
    if write_history {
        for balance in &snapshot.monetary_balances {
            if !balance.counts_as_wallet() {
                continue;
            }
            tx.execute(
                "INSERT INTO balance_history (account_id, provider, currency, available, cash, granted, voucher, recorded_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![snapshot.account_id, snapshot.provider.as_str(), balance.currency, balance.available, balance.cash, balance.granted, balance.voucher, when],
            )?;
        }
        for window in &snapshot.quota_windows {
            tx.execute(
                "INSERT INTO quota_history (account_id, provider, window_id, label, used_percent, remaining_percent, used, limit_value, window_minutes, reset_at, recorded_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![snapshot.account_id, snapshot.provider.as_str(), window.id, window.label, window.used_percent, window.remaining_percent, window.used, window.limit, window.window_minutes.map(|value| value as i64), window.reset_at, when],
            )?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn latest_snapshot(
    connection: &Connection,
    provider: ProviderId,
) -> Result<Option<ProviderSnapshot>, AppError> {
    let mut statement = connection.prepare(
        "SELECT payload_json FROM provider_snapshots WHERE provider = ?1 ORDER BY id DESC LIMIT 1",
    )?;
    let mut rows = statement.query([provider.as_str()])?;
    if let Some(row) = rows.next()? {
        let payload: String = row.get(0)?;
        Ok(serde_json::from_str(&payload).ok())
    } else {
        Ok(None)
    }
}

pub fn balance_points(
    connection: &Connection,
    provider: ProviderId,
    since: &str,
) -> Result<Vec<crate::quota::history::BalanceRow>, AppError> {
    let mut statement = connection.prepare(
        "SELECT recorded_at, currency, available FROM balance_history WHERE provider = ?1 AND recorded_at >= ?2 ORDER BY recorded_at ASC",
    )?;
    let rows = statement.query_map(params![provider.as_str(), since], |row| {
        Ok(crate::quota::history::BalanceRow {
            recorded_at: row.get(0)?,
            currency: row.get(1)?,
            available: row.get(2)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
}

pub fn quota_points(
    connection: &Connection,
    provider: ProviderId,
    since: &str,
) -> Result<Vec<crate::quota::history::QuotaRow>, AppError> {
    let mut statement = connection.prepare(
        "SELECT recorded_at, window_id, label, remaining_percent, reset_at FROM quota_history WHERE provider = ?1 AND recorded_at >= ?2 ORDER BY recorded_at ASC",
    )?;
    let rows = statement.query_map(params![provider.as_str(), since], |row| {
        Ok(crate::quota::history::QuotaRow {
            recorded_at: row.get(0)?,
            window_id: row.get(1)?,
            label: row.get(2)?,
            remaining_percent: row.get(3)?,
            reset_at: row.get(4)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
}

pub fn insert_alert_event(
    connection: &Connection,
    rule_id: &str,
    provider: AlertProvider,
    metric: &str,
    message: &str,
) -> Result<(), AppError> {
    assert_no_secrets(message)?;
    connection.execute(
        "INSERT INTO alert_events (rule_id, provider, metric, message, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![rule_id, provider.as_str(), metric, message, timestamp()],
    )?;
    Ok(())
}

pub fn latest_alert_time(
    connection: &Connection,
    rule_id: &str,
) -> Result<Option<String>, AppError> {
    let mut statement = connection.prepare(
        "SELECT created_at FROM alert_events WHERE rule_id = ?1 ORDER BY id DESC LIMIT 1",
    )?;
    let mut rows = statement.query([rule_id])?;
    if let Some(row) = rows.next()? {
        Ok(Some(row.get(0)?))
    } else {
        Ok(None)
    }
}

pub fn list_alert_events(connection: &Connection, limit: i64) -> Result<Vec<AlertEvent>, AppError> {
    let mut statement = connection.prepare(
        "SELECT id, rule_id, provider, metric, message, created_at FROM alert_events ORDER BY id DESC LIMIT ?1",
    )?;
    let rows = statement.query_map([limit], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, String>(5)?,
        ))
    })?;
    let mut events = Vec::new();
    for row in rows {
        let (id, rule_id, provider, metric, message, created_at) = row?;
        events.push(AlertEvent {
            id,
            rule_id,
            provider: AlertProvider::parse(&provider)?,
            metric,
            message,
            created_at,
        });
    }
    Ok(events)
}

pub fn update_alert_rule(
    connection: &Connection,
    id: &str,
    threshold: f64,
    enabled: bool,
) -> Result<(), AppError> {
    let changed = connection.execute(
        "UPDATE alert_rules SET threshold = ?2, enabled = ?3, updated_at = ?4 WHERE id = ?1",
        params![id, threshold, if enabled { 1 } else { 0 }, timestamp()],
    )?;
    if changed == 0 {
        return Err(AppError::new("UNKNOWN_RULE", "没有这条例警规则"));
    }
    Ok(())
}

fn enum_label<T: serde::Serialize>(value: &T) -> Result<String, AppError> {
    let json = serde_json::to_value(value)?;
    json.as_str()
        .map(str::to_string)
        .ok_or_else(|| AppError::new("JSON", "枚举无法写成文本"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrades_existing_rules_without_overwriting_thresholds_or_switches() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(SCHEMA).unwrap();
        let now = timestamp();
        db.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?1)",
            [&now],
        )
        .unwrap();
        seed_alert_rules(&db, &now).unwrap();
        update_alert_rule(&db, "codex-weekly", 42.0, false).unwrap();
        update_alert_rule(&db, "grok-credits", 22.0, false).unwrap();
        update_alert_rule(&db, "kimi-balance", 9.5, false).unwrap();
        db.execute(
            "INSERT INTO alert_rules
                (id, provider, metric, operator, threshold, cooldown_minutes, enabled, created_at, updated_at)
             VALUES ('gemini-local-tokens', 'gemini', ?1, 'gte', 25, 30, 1, ?2, ?2)",
            params![LEDGER_TOKEN_METRIC, now],
        )
        .unwrap();
        migrate(&db).unwrap();
        let rules = list_alert_rules(&db).unwrap();
        let saved = rules.iter().find(|rule| rule.id == "codex-weekly").unwrap();
        assert_eq!(saved.threshold, 42.0);
        assert!(!saved.enabled);
        let grok = rules.iter().find(|rule| rule.id == "grok-credits").unwrap();
        assert_eq!(grok.metric, "quota.subscription.remaining_percent");
        assert_eq!(grok.threshold, 22.0);
        assert!(!grok.enabled);
        let glm = rules.iter().find(|rule| rule.id == "glm-balance").unwrap();
        assert!(!glm.enabled);
        for (id, metric) in [
            ("kimi-balance", "balance.available.CNY"),
            ("kimi-balance-usd", "balance.available.USD"),
        ] {
            let rule = rules.iter().find(|rule| rule.id == id).unwrap();
            assert_eq!(rule.metric, metric);
            assert_eq!(rule.threshold, 9.5);
            assert!(!rule.enabled);
        }
        let local = rules
            .iter()
            .find(|rule| rule.id == "gemini-local-tokens")
            .unwrap();
        assert_eq!(local.threshold, 25.0);
        assert!(!local.enabled);
        update_alert_rule(&db, "glm-balance", 35.0, true).unwrap();
        migrate(&db).unwrap();
        let rules = list_alert_rules(&db).unwrap();
        let glm = rules.iter().find(|rule| rule.id == "glm-balance").unwrap();
        assert_eq!(glm.threshold, 35.0);
        assert!(glm.enabled);
        let glm_usd = rules
            .iter()
            .find(|rule| rule.id == "glm-balance-usd")
            .unwrap();
        assert_eq!(glm_usd.threshold, 20.0);
        assert!(!glm_usd.enabled);
        let glm_weekly = rules.iter().find(|rule| rule.id == "glm-weekly").unwrap();
        assert_eq!(glm_weekly.threshold, 10.0);
    }

    #[test]
    fn migration_is_idempotent_and_rejects_secret_payloads() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("data.db");
        let connection = open(&path).expect("open");
        migrate(&connection).expect("second migrate");
        assert_eq!(
            schema_version(&connection).expect("version"),
            SCHEMA_VERSION
        );
        assert!(setting(&connection, "monitor_deepseek")
            .expect("setting")
            .is_none());
        let rules = list_alert_rules(&connection).expect("rules");
        assert_eq!(rules.len(), 13);

        let secret = r#"{"access_token":"sk-thisisasecretvalue"}"#;
        let error = insert_snapshot_payload(
            &connection,
            Some("deepseek"),
            ProviderId::Deepseek,
            "ok",
            "official_api",
            secret,
        )
        .expect_err("secret must be rejected");
        assert_eq!(error.code, "SECRET_REJECTED");

        insert_snapshot_payload(
            &connection,
            Some("deepseek"),
            ProviderId::Deepseek,
            "not_configured",
            "official_api",
            r#"{"provider":"deepseek","status":"not_configured"}"#,
        )
        .expect("safe payload");

        let stored = std::fs::read(&path).expect("read db");
        let stored = String::from_utf8_lossy(&stored);
        assert!(!stored.contains("sk-thisisasecretvalue"));
    }
}
