const MIGRATION: &str = r#"
CREATE TABLE IF NOT EXISTS schedule_event (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    date       TEXT NOT NULL,
    start_time TEXT NOT NULL DEFAULT '',
    end_time   TEXT NOT NULL DEFAULT '',
    all_day    INTEGER NOT NULL DEFAULT 0,
    location   TEXT NOT NULL DEFAULT '',
    note       TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS todo_item (
    id       TEXT PRIMARY KEY,
    title    TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'P2',
    due_date TEXT NOT NULL DEFAULT '',
    status   TEXT NOT NULL DEFAULT '待办',
    note     TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS txn (
    id       TEXT PRIMARY KEY,
    kind     TEXT NOT NULL,
    amount   REAL NOT NULL DEFAULT 0,
    category TEXT NOT NULL DEFAULT '',
    account  TEXT NOT NULL DEFAULT '',
    date     TEXT NOT NULL,
    note     TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT
);
"#;

const MIGRATION_V2: &str = r#"
ALTER TABLE todo_item ADD COLUMN parent_id TEXT NOT NULL DEFAULT '';
ALTER TABLE todo_item ADD COLUMN focus INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS account (
    id       TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    type     TEXT NOT NULL DEFAULT '现金',
    balance  REAL NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0
);
"#;

const MIGRATION_V3: &str = r#"
ALTER TABLE schedule_event ADD COLUMN remind INTEGER NOT NULL DEFAULT 0;
"#;

const MIGRATION_V4: &str = r#"
CREATE TABLE IF NOT EXISTS agent_action (
    id           TEXT PRIMARY KEY,
    tool         TEXT NOT NULL,
    level        TEXT NOT NULL DEFAULT 'L2',
    args_json    TEXT NOT NULL DEFAULT '',
    preview      TEXT NOT NULL DEFAULT '',
    undo_payload TEXT,
    status       TEXT NOT NULL DEFAULT 'executed',
    created_at   INTEGER NOT NULL DEFAULT 0,
    executed_at  INTEGER,
    undone_at    INTEGER
);
"#;

const MIGRATION_V5: &str = r#"
CREATE TABLE IF NOT EXISTS llm_usage (
    id         TEXT PRIMARY KEY,
    model      TEXT NOT NULL DEFAULT 'deepseek-flash',
    profile    TEXT NOT NULL DEFAULT 'fast',
    token_in   INTEGER NOT NULL DEFAULT 0,
    token_out  INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    ok         INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL DEFAULT 0
);
"#;

const MIGRATION_V6: &str = r#"
CREATE TABLE IF NOT EXISTS memory (
    id         TEXT PRIMARY KEY,
    content    TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT 0
);
"#;

const MIGRATION_V7: &str = r#"
CREATE TABLE IF NOT EXISTS report (
    id         TEXT PRIMARY KEY,
    type       TEXT NOT NULL DEFAULT 'week',
    title      TEXT NOT NULL,
    content    TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT 0
);
"#;

const MIGRATION_V8: &str = r#"
ALTER TABLE schedule_event ADD COLUMN attachments TEXT;
ALTER TABLE todo_item ADD COLUMN attachments TEXT;
"#;

pub fn migrations() -> Vec<tauri_plugin_sql::Migration> {
    vec![
        tauri_plugin_sql::Migration {
            version: 1,
            description: "create_initial_tables",
            sql: MIGRATION,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 2,
            description: "add_subtask_focus_account",
            sql: MIGRATION_V2,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 3,
            description: "add_schedule_remind",
            sql: MIGRATION_V3,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 4,
            description: "add_agent_action",
            sql: MIGRATION_V4,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 5,
            description: "add_llm_usage",
            sql: MIGRATION_V5,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 6,
            description: "add_memory",
            sql: MIGRATION_V6,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 7,
            description: "add_report",
            sql: MIGRATION_V7,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 8,
            description: "add_attachments",
            sql: MIGRATION_V8,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
    ]
}
