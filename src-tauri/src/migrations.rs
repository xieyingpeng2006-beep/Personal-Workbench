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

const MIGRATION_V9: &str = r#"
CREATE TABLE music_library_root (
    id TEXT PRIMARY KEY NOT NULL,
    canonical_path TEXT NOT NULL,
    path_key TEXT NOT NULL UNIQUE,
    recursive INTEGER NOT NULL DEFAULT 1 CHECK (recursive IN (0, 1)),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    created_at INTEGER NOT NULL,
    last_scan_at INTEGER
);

CREATE TABLE music_local_track (
    id TEXT PRIMARY KEY NOT NULL,
    canonical_path TEXT NOT NULL,
    path_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    artists_json TEXT NOT NULL DEFAULT '[]',
    album TEXT,
    duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
    file_size INTEGER NOT NULL CHECK (file_size >= 0),
    mtime INTEGER NOT NULL,
    availability TEXT NOT NULL DEFAULT 'available'
        CHECK (availability IN ('available', 'missing', 'unreadable')),
    added_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    lyric_path TEXT
);

CREATE TABLE music_library_membership (
    root_id TEXT NOT NULL,
    track_id TEXT NOT NULL,
    PRIMARY KEY (root_id, track_id),
    FOREIGN KEY (root_id) REFERENCES music_library_root(id) ON DELETE CASCADE,
    FOREIGN KEY (track_id) REFERENCES music_local_track(id) ON DELETE CASCADE
);

CREATE INDEX idx_music_library_membership_track ON music_library_membership(track_id);
CREATE INDEX idx_music_local_track_availability ON music_local_track(availability);
"#;

const MIGRATION_V10: &str = r#"
ALTER TABLE music_local_track ADD COLUMN metadata_edited INTEGER NOT NULL DEFAULT 0
    CHECK (metadata_edited IN (0, 1));
"#;

const MIGRATION_V11: &str = r#"
ALTER TABLE music_local_track ADD COLUMN cover_key TEXT;
ALTER TABLE music_local_track ADD COLUMN cover_source TEXT NOT NULL DEFAULT 'none'
    CHECK (cover_source IN ('none','embedded','sidecar','manual'));
ALTER TABLE music_local_track ADD COLUMN cover_edited INTEGER NOT NULL DEFAULT 0
    CHECK (cover_edited IN (0,1));
"#;

const MIGRATION_V12: &str = r#"
CREATE TABLE playlists (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE playlist_tracks (
    id TEXT PRIMARY KEY NOT NULL,
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK(source IN ('local','netease','kugou')),
    source_id TEXT NOT NULL,
    local_track_id TEXT REFERENCES music_local_track(id) ON DELETE SET NULL,
    snapshot_json TEXT NOT NULL,
    local_path_snapshot TEXT,
    position INTEGER NOT NULL CHECK(position >= 0),
    added_at INTEGER NOT NULL,
    UNIQUE(playlist_id,source,source_id),
    CHECK(source='local' OR local_track_id IS NULL),
    CHECK(source='local' OR local_path_snapshot IS NULL)
);
CREATE INDEX idx_playlist_tracks_order ON playlist_tracks(playlist_id,position,id);
CREATE INDEX idx_playlist_tracks_local ON playlist_tracks(local_track_id);
CREATE TABLE music_lyric_cache (
    cache_key TEXT PRIMARY KEY NOT NULL,
    target_source TEXT NOT NULL CHECK(target_source IN ('local','netease','kugou')),
    target_id TEXT NOT NULL,
    metadata_key TEXT NOT NULL,
    matched_source TEXT NOT NULL CHECK(matched_source IN ('local','netease','kugou')),
    matched_id TEXT NOT NULL,
    lrc TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL CHECK(expires_at > fetched_at)
);
CREATE INDEX idx_music_lyric_cache_expiry ON music_lyric_cache(expires_at);
CREATE TABLE music_lyric_overrides (
    target_source TEXT NOT NULL CHECK(target_source IN ('local','netease','kugou')),
    target_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('manual_search','imported_lrc')),
    lrc TEXT NOT NULL,
    selected_source TEXT CHECK(selected_source IS NULL OR selected_source='netease'),
    selected_id TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(target_source,target_id),
    CHECK((kind='manual_search' AND selected_source IS NOT NULL AND selected_source='netease' AND selected_id IS NOT NULL)
       OR (kind='imported_lrc' AND selected_source IS NULL AND selected_id IS NULL))
);
"#;

const MIGRATION_V13: &str = r#"
CREATE TABLE playlist_tracks_v13 (
    id TEXT PRIMARY KEY NOT NULL,
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK(source IN ('local','netease','kugou','qqmusic')),
    source_id TEXT NOT NULL,
    local_track_id TEXT REFERENCES music_local_track(id) ON DELETE SET NULL,
    snapshot_json TEXT NOT NULL,
    local_path_snapshot TEXT,
    position INTEGER NOT NULL CHECK(position >= 0),
    added_at INTEGER NOT NULL,
    UNIQUE(playlist_id,source,source_id),
    CHECK(source='local' OR local_track_id IS NULL),
    CHECK(source='local' OR local_path_snapshot IS NULL)
);
CREATE TABLE music_lyric_cache_v13 (
    cache_key TEXT PRIMARY KEY NOT NULL,
    target_source TEXT NOT NULL CHECK(target_source IN ('local','netease','kugou','qqmusic')),
    target_id TEXT NOT NULL,
    metadata_key TEXT NOT NULL,
    matched_source TEXT NOT NULL CHECK(matched_source IN ('local','netease','kugou','qqmusic')),
    matched_id TEXT NOT NULL,
    lrc TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL CHECK(expires_at > fetched_at)
);
CREATE TABLE music_lyric_overrides_v13 (
    target_source TEXT NOT NULL CHECK(target_source IN ('local','netease','kugou','qqmusic')),
    target_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('manual_search','imported_lrc')),
    lrc TEXT NOT NULL,
    selected_source TEXT CHECK(selected_source IS NULL OR selected_source='netease'),
    selected_id TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(target_source,target_id),
    CHECK((kind='manual_search' AND selected_source IS NOT NULL AND selected_source='netease' AND selected_id IS NOT NULL)
       OR (kind='imported_lrc' AND selected_source IS NULL AND selected_id IS NULL))
);

INSERT INTO playlist_tracks_v13 (id,playlist_id,source,source_id,local_track_id,snapshot_json,local_path_snapshot,position,added_at) SELECT id,playlist_id,source,source_id,local_track_id,snapshot_json,local_path_snapshot,position,added_at FROM playlist_tracks;

INSERT INTO music_lyric_cache_v13 (cache_key,target_source,target_id,metadata_key,matched_source,matched_id,lrc,fetched_at,expires_at) SELECT cache_key,target_source,target_id,metadata_key,matched_source,matched_id,lrc,fetched_at,expires_at FROM music_lyric_cache;

INSERT INTO music_lyric_overrides_v13 (target_source,target_id,kind,lrc,selected_source,selected_id,updated_at) SELECT target_source,target_id,kind,lrc,selected_source,selected_id,updated_at FROM music_lyric_overrides;

-- SQLx wraps the entire migration and its version record in one transaction.
-- Abort rather than committing an incomplete copy or broken foreign keys.
CREATE TEMP TABLE qqmusic_v13_guard (valid INTEGER NOT NULL CHECK(valid=1));
INSERT INTO qqmusic_v13_guard SELECT (SELECT count(*) FROM playlist_tracks) = (SELECT count(*) FROM playlist_tracks_v13);
INSERT INTO qqmusic_v13_guard SELECT (SELECT count(*) FROM music_lyric_cache) = (SELECT count(*) FROM music_lyric_cache_v13);
INSERT INTO qqmusic_v13_guard SELECT (SELECT count(*) FROM music_lyric_overrides) = (SELECT count(*) FROM music_lyric_overrides_v13);
INSERT INTO qqmusic_v13_guard SELECT 0 FROM pragma_foreign_key_check;
DROP TABLE playlist_tracks;
ALTER TABLE playlist_tracks_v13 RENAME TO playlist_tracks;
DROP TABLE music_lyric_cache;
ALTER TABLE music_lyric_cache_v13 RENAME TO music_lyric_cache;
DROP TABLE music_lyric_overrides;
ALTER TABLE music_lyric_overrides_v13 RENAME TO music_lyric_overrides;
CREATE INDEX idx_playlist_tracks_order ON playlist_tracks(playlist_id,position,id);
CREATE INDEX idx_playlist_tracks_local ON playlist_tracks(local_track_id);
CREATE INDEX idx_music_lyric_cache_expiry ON music_lyric_cache(expires_at);
INSERT INTO qqmusic_v13_guard SELECT 0 FROM pragma_foreign_key_check;
DROP TABLE qqmusic_v13_guard;
"#;

pub(crate) const MIGRATION_V14: &str = r#"
CREATE TABLE music_accounts (
    platform TEXT PRIMARY KEY CHECK(platform IN ('netease','kugou','qqmusic')),
    cookie TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unverified' CHECK(status IN ('unverified','verified')),
    revision TEXT NOT NULL,
    checked_at INTEGER,
    failure_code TEXT
);
"#;

pub(crate) const MIGRATION_V15: &str = r#"
CREATE TABLE lx_sources (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 128),
    current_version TEXT,
    enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
    FOREIGN KEY (id,current_version) REFERENCES lx_source_versions(source_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE lx_source_versions (
    id TEXT PRIMARY KEY NOT NULL,
    source_id TEXT NOT NULL REFERENCES lx_sources(id) ON DELETE CASCADE,
    file_hash TEXT NOT NULL CHECK(length(file_hash)=64 AND file_hash NOT GLOB '*[^0-9a-f]*'),
    byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 1048576),
    allowed_domains TEXT NOT NULL CHECK(json_valid(allowed_domains) AND json_type(allowed_domains)='array'),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(source_id,id)
);
CREATE INDEX lx_versions_source ON lx_source_versions(source_id,created_at);
"#;

// V16 was never published. Keep all existing migration SQL/checksums intact.
// Retired playlist/lyric records remain recoverable and are excluded by supported-source reads.
const MIGRATION_V17: &str = r#"
UPDATE lx_sources SET enabled=0, current_version=NULL;
DELETE FROM lx_source_versions;
DELETE FROM lx_sources;
DROP TABLE lx_source_versions;
DROP TABLE lx_sources;
"#;

// Promote legacy orphan/self-linked tasks without deleting any user content.
const MIGRATION_V18: &str = r#"
UPDATE todo_item SET parent_id=''
WHERE parent_id<>'' AND (parent_id=id OR parent_id NOT IN (SELECT id FROM todo_item));
"#;

const MIGRATION_V19: &str = r#"
CREATE TABLE IF NOT EXISTS agent_session (
 id TEXT PRIMARY KEY,
 mode TEXT NOT NULL CHECK(mode IN ('chat','work')),
 title TEXT NOT NULL,
 payload TEXT NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_session_updated ON agent_session(updated_at);
"#;

const MIGRATION_V20: &str = r#"
CREATE INDEX IF NOT EXISTS idx_llm_usage_time_id ON llm_usage(created_at DESC, id DESC);
"#;

const MIGRATION_V21: &str = r#"
ALTER TABLE memory ADD COLUMN scope TEXT NOT NULL DEFAULT 'legacy' CHECK(scope IN ('chat','work','legacy'));
ALTER TABLE memory ADD COLUMN source_session_id TEXT;
CREATE INDEX idx_memory_scope_time ON memory(scope, created_at DESC);
CREATE INDEX idx_memory_session_time ON memory(scope, source_session_id, created_at DESC) WHERE source_session_id IS NOT NULL;
"#;

const MIGRATION_V22: &str = r#"
ALTER TABLE playlists ADD COLUMN combined INTEGER NOT NULL DEFAULT 0 CHECK(combined IN (0,1));
"#;

const MIGRATION_V23: &str = r#"
ALTER TABLE todo_item ADD COLUMN timing TEXT NOT NULL DEFAULT '';
CREATE TABLE task_center (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, payload TEXT NOT NULL);
INSERT INTO task_center VALUES(1,0,'{"tasks":[],"history":[],"seen":{}}');
"#;

const MIGRATION_V24: &str = r#"
ALTER TABLE memory ADD COLUMN category TEXT NOT NULL DEFAULT '通用';
ALTER TABLE memory ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual' CHECK(origin IN ('manual','session','derived'));
ALTER TABLE memory ADD COLUMN share_remote INTEGER NOT NULL DEFAULT 0 CHECK(share_remote IN (0,1));
ALTER TABLE memory ADD COLUMN share_meta TEXT;
UPDATE memory SET origin = 'session' WHERE source_session_id IS NOT NULL;
CREATE INDEX idx_memory_scope_created_id ON memory(scope, created_at DESC, id DESC);

CREATE TABLE finance_import_batch (
    id TEXT PRIMARY KEY NOT NULL,
    source_name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','undone')),
    undone_at INTEGER,
    records_json TEXT NOT NULL
);
CREATE INDEX idx_finance_import_batch_created ON finance_import_batch(created_at DESC, id DESC);

CREATE TABLE brief_report (
    id TEXT PRIMARY KEY NOT NULL,
    day TEXT NOT NULL,
    period TEXT NOT NULL CHECK(period IN ('morning','evening')),
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('manual','scheduled','task_manual')),
    related_json TEXT NOT NULL DEFAULT '{}',
    content_hash TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE INDEX idx_brief_report_day_period ON brief_report(day DESC, period, created_at DESC);

CREATE TABLE journal_entry (
    id TEXT PRIMARY KEY NOT NULL,
    day TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text' CHECK(kind IN ('text','reply','audio')),
    source_session_id TEXT,
    audio_id TEXT,
    audio_name TEXT,
    audio_duration_ms INTEGER CHECK(audio_duration_ms IS NULL OR audio_duration_ms >= 0),
    transcript_status TEXT NOT NULL DEFAULT 'none' CHECK(transcript_status IN ('none','done','unavailable','failed')),
    transcript_note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX idx_journal_day_created ON journal_entry(day DESC, created_at DESC);
CREATE INDEX idx_journal_audio_id ON journal_entry(audio_id) WHERE audio_id IS NOT NULL;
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
        tauri_plugin_sql::Migration {
            version: 9,
            description: "add_music_library",
            sql: MIGRATION_V9,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 10,
            description: "preserve_local_metadata_edits",
            sql: MIGRATION_V10,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 11,
            description: "add_local_track_artwork",
            sql: MIGRATION_V11,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 12,
            description: "add_playlists_and_persistent_lyrics",
            sql: MIGRATION_V12,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 13,
            description: "add_qqmusic_source_constraints",
            sql: MIGRATION_V13,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 14,
            description: "persist_music_account_verification",
            sql: MIGRATION_V14,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 15,
            description: "add_lx_source_registry_and_versions",
            sql: MIGRATION_V15,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 17,
            description: "p5_retire_online_plugins",
            sql: MIGRATION_V17,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 18,
            description: "repair_orphan_todo_relationships",
            sql: MIGRATION_V18,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 19,
            description: "persist_agent_chat_work_sessions",
            sql: MIGRATION_V19,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 20,
            description: "index_llm_usage_by_time",
            sql: MIGRATION_V20,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 21,
            description: "isolate_agent_chat_work_memory",
            sql: MIGRATION_V21,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 22,
            description: "distinguish_user_combined_playlists",
            sql: MIGRATION_V22,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 23,
            description: "todo_timing_and_task_center",
            sql: MIGRATION_V23,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
        tauri_plugin_sql::Migration {
            version: 24,
            description: "memory_meta_finance_batches_briefs_and_journal",
            sql: MIGRATION_V24,
            kind: tauri_plugin_sql::MigrationKind::Up,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::{sqlite::SqlitePoolOptions, SqlitePool};

    #[test]
    fn v24_upgrade_preserves_memories_without_expanding_remote_share_and_adds_new_tables() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            for migration in migrations().into_iter().skip(8).take(14) {
                sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
            }
            sqlx::query("INSERT INTO memory(id,content,created_at,scope,source_session_id) VALUES ('m-manual','手动偏好',10,'chat',NULL),('m-sess','会话记忆',20,'work','sess-1'),('m-old','旧记忆',5,'legacy',NULL)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::raw_sql(MIGRATION_V24).execute(&pool).await.unwrap();
            let rows: Vec<(String, String, String, i64, Option<String>)> = sqlx::query_as(
                "SELECT id,category,origin,share_remote,share_meta FROM memory ORDER BY id",
            )
            .fetch_all(&pool)
            .await
            .unwrap();
            assert_eq!(
                rows,
                vec![
                    ("m-manual".into(), "通用".into(), "manual".into(), 0, None),
                    ("m-old".into(), "通用".into(), "manual".into(), 0, None),
                    ("m-sess".into(), "通用".into(), "session".into(), 0, None),
                ]
            );
            for invalid in [
                "INSERT INTO memory(id,content,created_at,scope,origin) VALUES ('bad1','x',1,'chat','auto')",
                "INSERT INTO memory(id,content,created_at,scope,share_remote) VALUES ('bad2','x',1,'chat',2)",
                "INSERT INTO finance_import_batch(id,source_name,created_at,status,records_json) VALUES ('b1','a.csv',1,'bad','[]')",
                "INSERT INTO brief_report(id,day,period,title,content,source,created_at) VALUES ('r1','2026-12-21','noon','t','c','manual',1)",
                "INSERT INTO journal_entry(id,day,title,content,kind,created_at,updated_at) VALUES ('j1','2026-12-21','t','c','video',1,1)",
                "INSERT INTO journal_entry(id,day,title,content,kind,audio_duration_ms,created_at,updated_at) VALUES ('j2','2026-12-21','t','c','audio',-1,1,1)",
            ] {
                assert!(sqlx::query(invalid).execute(&pool).await.is_err(), "{invalid}");
            }
            let existing_todo: String =
                sqlx::query_scalar("SELECT title FROM todo_item WHERE id='old'")
                    .fetch_one(&pool)
                    .await
                    .unwrap();
            assert_eq!(existing_todo, "原待办");
        });
    }

    #[test]
    fn task_center_upgrade_preserves_todos_and_guards_revisions() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            sqlx::query("INSERT INTO todo_item(id,title) VALUES ('task-v23','example')").execute(&pool).await.unwrap();
            sqlx::raw_sql(MIGRATION_V23).execute(&pool).await.unwrap();
            let value: String = sqlx::query_scalar("SELECT timing FROM todo_item WHERE id='task-v23'").fetch_one(&pool).await.unwrap();
            assert_eq!(value,"");
            for expected in [1,0] {
                let n = sqlx::query("UPDATE task_center SET revision=revision+1 WHERE revision=0").execute(&pool).await.unwrap();
                assert_eq!(n.rows_affected(),expected);
            }
        });
    }

    #[test]
    fn chat_work_migration_keeps_business_rows_and_roundtrips_sessions() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            sqlx::raw_sql(MIGRATION_V19).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO agent_session(id,mode,title,payload,updated_at) VALUES('session','work','任务','{\"history\":[1]}',1)").execute(&pool).await.unwrap();
            let payload: String = sqlx::query_scalar("SELECT payload FROM agent_session WHERE id='session'").fetch_one(&pool).await.unwrap();
            assert_eq!(payload, "{\"history\":[1]}");
            let title: String = sqlx::query_scalar("SELECT title FROM todo_item WHERE id='old'").fetch_one(&pool).await.unwrap();
            assert_eq!(title, "原待办");
            assert_eq!(migrations().iter().find(|item| item.version == 19).unwrap().description, "persist_agent_chat_work_sessions");
        });
    }

    #[test]
    fn usage_index_migration_preserves_historical_ledger() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            sqlx::query("INSERT INTO llm_usage (id, model, profile, token_in, token_out, latency_ms, ok, created_at) VALUES ('old-call', 'deepseek-flash', 'low', 700, 25, 150, 1, 1000)")
                .execute(&pool).await.unwrap();
            sqlx::raw_sql(MIGRATION_V20).execute(&pool).await.unwrap();
            let row: (i64, i64) = sqlx::query_as("SELECT token_in, token_out FROM llm_usage WHERE id='old-call'")
                .fetch_one(&pool).await.unwrap();
            assert_eq!(row, (700, 25));
            let indexes: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sqlite_master WHERE name='idx_llm_usage_time_id'")
                .fetch_one(&pool).await.unwrap();
            assert_eq!(indexes, 1);
        });
    }

    #[test]
    fn agent_memory_migration_keeps_unattributed_rows_as_legacy() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            sqlx::query("INSERT INTO memory (id,content,created_at) VALUES ('old','保留原文',1)")
                .execute(&pool).await.unwrap();
            sqlx::raw_sql(MIGRATION_V21).execute(&pool).await.unwrap();
            let old: (String, String, Option<String>) = sqlx::query_as(
                "SELECT content,scope,source_session_id FROM memory WHERE id='old'",
            ).fetch_one(&pool).await.unwrap();
            assert_eq!(old, ("保留原文".into(), "legacy".into(), None));
            assert!(sqlx::query("INSERT INTO memory (id,content,created_at,scope) VALUES ('bad','内容',2,'shared')")
                .execute(&pool).await.is_err());
        });
    }

    #[test]
    fn orphan_repair_preserves_content_and_valid_relationships() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            sqlx::raw_sql("INSERT INTO todo_item(id,title,parent_id,attachments) VALUES ('child','kept','old','[]'),('orphan','kept','missing','[1]'),('self','kept','self','[]');").execute(&pool).await.unwrap();
            sqlx::raw_sql(MIGRATION_V18).execute(&pool).await.unwrap();
            let rows: Vec<(String, String, String)> =
                sqlx::query_as("SELECT id,parent_id,attachments FROM todo_item ORDER BY id")
                    .fetch_all(&pool)
                    .await
                    .unwrap();
            assert!(rows.contains(&("child".into(), "old".into(), "[]".into())));
            assert!(rows.contains(&("orphan".into(), "".into(), "[1]".into())));
            assert!(rows.contains(&("self".into(), "".into(), "[]".into())));
        });
    }

    async fn version_eight() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        for migration in migrations().into_iter().take(8) {
            sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
        }
        sqlx::raw_sql(
            "INSERT INTO todo_item (id,title,attachments) VALUES ('old','原待办','[]');
            INSERT INTO schedule_event (id,title,date) VALUES ('event','原日程','2026-10-08');
            INSERT INTO txn (id,kind,amount,date) VALUES ('money','支出',42,'2026-10-08');
            INSERT INTO meta VALUES ('initialized','true');",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    async fn seed_library(pool: &SqlitePool) {
        sqlx::raw_sql("INSERT INTO music_library_root (id,canonical_path,path_key,created_at)
                VALUES ('r1','root1','root1',1),('r2','root2','root2',1);
            INSERT INTO music_local_track (id,canonical_path,path_key,title,file_size,mtime,added_at,last_seen_at)
                VALUES ('t1','track1','track1','song',1,1,1,1);
            INSERT INTO music_library_membership VALUES ('r1','t1'),('r2','t1');")
            .execute(pool).await.unwrap();
    }

    #[test]
    fn migration_order_and_descriptions_are_preserved() {
        let migrations: Vec<_> = migrations().into_iter().take(9).collect();
        assert_eq!(
            migrations.iter().map(|m| m.version).collect::<Vec<_>>(),
            (1..=9).collect::<Vec<_>>()
        );
        assert_eq!(
            migrations.iter().map(|m| m.description).collect::<Vec<_>>(),
            vec![
                "create_initial_tables",
                "add_subtask_focus_account",
                "add_schedule_remind",
                "add_agent_action",
                "add_llm_usage",
                "add_memory",
                "add_report",
                "add_attachments",
                "add_music_library",
            ]
        );
    }

    #[test]
    fn v8_upgrade_preserves_business_rows_and_creates_only_three_tables() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            let before: Vec<(String, String)> = sqlx::query_as(
                "SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name",
            )
            .fetch_all(&pool)
            .await
            .unwrap();
            sqlx::raw_sql(MIGRATION_V9).execute(&pool).await.unwrap();
            let after: Vec<(String, String)> = sqlx::query_as("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'music_%' ORDER BY name")
                .fetch_all(&pool).await.unwrap();
            assert_eq!(before, after);
            let count: (i64,) = sqlx::query_as(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name LIKE 'music_%'",
            )
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(count.0, 3);
            assert_eq!(
                sqlx::query_as::<_, (String, String)>(
                    "SELECT title,attachments FROM todo_item WHERE id='old'"
                )
                .fetch_one(&pool)
                .await
                .unwrap(),
                ("原待办".into(), "[]".into())
            );
            assert_eq!(
                sqlx::query_as::<_, (String,)>("SELECT title FROM schedule_event WHERE id='event'")
                    .fetch_one(&pool)
                    .await
                    .unwrap()
                    .0,
                "原日程"
            );
            assert_eq!(
                sqlx::query_as::<_, (f64,)>("SELECT amount FROM txn WHERE id='money'")
                    .fetch_one(&pool)
                    .await
                    .unwrap()
                    .0,
                42.0
            );
            assert_eq!(
                sqlx::query_as::<_, (String,)>("SELECT value FROM meta WHERE key='initialized'")
                    .fetch_one(&pool)
                    .await
                    .unwrap()
                    .0,
                "true"
            );
        });
    }

    #[test]
    fn library_constraints_and_overlapping_memberships_are_enforced() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            sqlx::raw_sql(MIGRATION_V9).execute(&pool).await.unwrap();
            seed_library(&pool).await;
            let foreign_keys: (i64,) = sqlx::query_as("PRAGMA foreign_keys")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(foreign_keys.0, 1);
            for invalid in [
                "INSERT INTO music_library_membership VALUES ('absent','t1')",
                "INSERT INTO music_library_membership VALUES ('r1','absent')",
                "INSERT INTO music_library_membership VALUES ('r1','t1')",
                "INSERT INTO music_library_root (id,canonical_path,path_key,created_at) VALUES ('r3','other','root1',1)",
                "INSERT INTO music_local_track (id,canonical_path,path_key,title,file_size,mtime,added_at,last_seen_at) VALUES ('t2','other','track1','x',1,1,1,1)",
                "UPDATE music_library_root SET recursive=2",
                "UPDATE music_library_root SET enabled=-1",
                "UPDATE music_local_track SET availability='unknown'",
                "UPDATE music_local_track SET file_size=-1",
                "UPDATE music_local_track SET duration_ms=-1",
            ] {
                assert!(sqlx::query(invalid).execute(&pool).await.is_err(), "{invalid}");
            }
            sqlx::query("DELETE FROM music_library_root WHERE id='r1'")
                .execute(&pool)
                .await
                .unwrap();
            assert_eq!(
                sqlx::query_as::<_, (i64,)>("SELECT COUNT(*) FROM music_local_track")
                    .fetch_one(&pool)
                    .await
                    .unwrap()
                    .0,
                1
            );
            assert_eq!(
                sqlx::query_as::<_, (String,)>("SELECT root_id FROM music_library_membership")
                    .fetch_one(&pool)
                    .await
                    .unwrap()
                    .0,
                "r2"
            );
            sqlx::query("DELETE FROM music_local_track WHERE id='t1'")
                .execute(&pool)
                .await
                .unwrap();
            assert_eq!(
                sqlx::query_as::<_, (i64,)>("SELECT COUNT(*) FROM music_library_membership")
                    .fetch_one(&pool)
                    .await
                    .unwrap()
                    .0,
                0
            );
            // Standalone tracks need no membership; duration and lyric are optional.
            sqlx::query("INSERT INTO music_local_track (id,canonical_path,path_key,title,file_size,mtime,added_at,last_seen_at) VALUES ('single','single','single','x',0,0,0,0)").execute(&pool).await.unwrap();
            assert_eq!(
                sqlx::query_as::<_, (String, Option<i64>, Option<String>)>(
                    "SELECT artists_json,duration_ms,lyric_path FROM music_local_track"
                )
                .fetch_one(&pool)
                .await
                .unwrap(),
                ("[]".into(), None, None)
            );
        });
    }

    #[test]
    fn failed_migration_transaction_leaves_v8_untouched() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            let mut transaction = pool.begin().await.unwrap();
            sqlx::raw_sql(MIGRATION_V9)
                .execute(&mut *transaction)
                .await
                .unwrap();
            assert!(sqlx::query("INSERT INTO nonexistent VALUES (1)")
                .execute(&mut *transaction)
                .await
                .is_err());
            transaction.rollback().await.unwrap();
            assert_eq!(
                sqlx::query_as::<_, (i64,)>(
                    "SELECT COUNT(*) FROM sqlite_master WHERE name LIKE 'music_%'"
                )
                .fetch_one(&pool)
                .await
                .unwrap()
                .0,
                0
            );
            assert_eq!(
                sqlx::query_as::<_, (String,)>("SELECT title FROM todo_item WHERE id='old'")
                    .fetch_one(&pool)
                    .await
                    .unwrap()
                    .0,
                "原待办"
            );
        });
    }
    #[test]
    fn v10_adds_edit_protection_without_changing_existing_library_or_business_data() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            sqlx::raw_sql(MIGRATION_V9).execute(&pool).await.unwrap();
            seed_library(&pool).await;
            sqlx::raw_sql(MIGRATION_V10).execute(&pool).await.unwrap();
            let row: (String, i64, i64) = sqlx::query_as(
                "SELECT title,file_size,metadata_edited FROM music_local_track WHERE id='t1'",
            )
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(row, ("song".into(), 1, 0));
            let links: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM music_library_membership")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(links.0, 2);
            let business: (String,) = sqlx::query_as("SELECT title FROM todo_item WHERE id='old'")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(business.0, "原待办");
            assert!(
                sqlx::query("UPDATE music_local_track SET metadata_edited=2")
                    .execute(&pool)
                    .await
                    .is_err()
            );
            assert_eq!(
                migrations()
                    .iter()
                    .take(10)
                    .map(|migration| migration.version)
                    .collect::<Vec<_>>(),
                (1..=10).collect::<Vec<_>>()
            );
            assert_eq!(migrations()[9].description, "preserve_local_metadata_edits");
        });
    }

    #[test]
    fn v11_preserves_rows_and_independent_edit_flags_and_enforces_cover_values() {
        tauri::async_runtime::block_on(async {
            let pool = version_eight().await;
            sqlx::raw_sql(MIGRATION_V9).execute(&pool).await.unwrap();
            seed_library(&pool).await;
            sqlx::raw_sql(MIGRATION_V10).execute(&pool).await.unwrap();
            sqlx::query("UPDATE music_local_track SET metadata_edited=1")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::raw_sql(MIGRATION_V11).execute(&pool).await.unwrap();
            let row: (Option<String>, String, i64, i64) = sqlx::query_as(
                "SELECT cover_key,cover_source,cover_edited,metadata_edited FROM music_local_track",
            )
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(row, (None, "none".into(), 0, 1));
            for sql in [
                "UPDATE music_local_track SET cover_source='bogus'",
                "UPDATE music_local_track SET cover_edited=2",
            ] {
                assert!(sqlx::query(sql).execute(&pool).await.is_err());
            }
            assert_eq!(migrations()[10].version, 11);
            let memberships: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM music_library_membership")
                    .fetch_one(&pool)
                    .await
                    .unwrap();
            assert_eq!(memberships, 2);
        });
    }
}
