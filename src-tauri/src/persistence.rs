use serde::Deserialize;
use serde_json::Value;
use sqlx::SqlitePool;
use tauri_plugin_sql::{DbInstances, DbPool};

#[derive(Deserialize)]
pub struct Statement {
    query: String,
    values: Vec<Value>,
    #[serde(rename = "expectedRows", default)]
    expected_rows: Option<u64>,
}

// All statements share one acquired connection; frontend BEGIN/COMMIT calls
// cannot guarantee this because the SQL plugin executes through a pool.
async fn execute_batch(pool: &SqlitePool, statements: Vec<Statement>) -> Result<(), String> {
    let mut transaction = pool.begin().await.map_err(|e| e.to_string())?;
    for statement in statements {
        let mut query = sqlx::query(&statement.query);
        for value in statement.values {
            query = match value {
                Value::Null => query.bind(None::<String>),
                Value::Bool(v) => query.bind(v),
                Value::Number(v) if v.is_i64() => query.bind(v.as_i64()),
                Value::Number(v) => query.bind(v.as_f64()),
                Value::String(v) => query.bind(v),
                v => query.bind(v.to_string()),
            };
        }
        let result = query.execute(&mut *transaction).await;
        if let (Some(expected), Ok(done)) = (statement.expected_rows, &result) {
            if done.rows_affected() != expected {
                transaction.rollback().await.map_err(|e| e.to_string())?;
                return Err("记录或批次已变化，已撤回全部操作，请重新预览".into());
            }
        }
        if let Err(error) = result {
            transaction
                .rollback()
                .await
                .map_err(|rollback| format!("写入失败: {error}; 回滚失败: {rollback}"))?;
            return Err(error.to_string());
        }
    }
    transaction.commit().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn execute_transaction(
    databases: tauri::State<'_, DbInstances>,
    statements: Vec<Statement>,
) -> Result<(), String> {
    let pool = database_pool(&databases).await?;
    execute_batch(&pool, statements).await
}

pub async fn database_pool(databases: &DbInstances) -> Result<SqlitePool, String> {
    let instances = databases.0.read().await;
    let Some(DbPool::Sqlite(pool)) = instances.get("sqlite:workbench.db") else {
        return Err("数据库尚未就绪，请稍后重试".into());
    };
    Ok(pool.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn statement(query: &str, values: Vec<Value>) -> Statement {
        Statement {
            query: query.into(),
            values,
            expected_rows: None,
        }
    }

    #[test]
    fn changed_record_rolls_back_the_whole_batch() {
        tauri::async_runtime::block_on(async {
            let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
            sqlx::query("CREATE TABLE rows_test (id INTEGER PRIMARY KEY)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO rows_test VALUES(1),(2)")
                .execute(&pool)
                .await
                .unwrap();
            let mut guarded = statement("DELETE FROM rows_test WHERE id=3", vec![]);
            guarded.expected_rows = Some(1);
            let result = execute_batch(
                &pool,
                vec![
                    statement("DELETE FROM rows_test WHERE id=1", vec![]),
                    guarded,
                ],
            )
            .await;
            assert!(result.is_err());
            let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM rows_test")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(count, 2);
        });
    }

    #[test]
    fn expected_rows_deserializes_from_the_frontend_camel_case_field() {
        let guarded: Statement = serde_json::from_value(serde_json::json!({
            "query": "DELETE FROM rows_test WHERE id=$1",
            "values": [1],
            "expectedRows": 1
        }))
        .unwrap();
        assert_eq!(guarded.expected_rows, Some(1));
        let plain: Statement = serde_json::from_value(serde_json::json!({
            "query": "DELETE FROM rows_test",
            "values": []
        }))
        .unwrap();
        assert_eq!(plain.expected_rows, None);
    }

    #[test]
    fn stale_batch_update_rolls_back_every_deleted_record() {
        tauri::async_runtime::block_on(async {
            let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
            sqlx::query("CREATE TABLE rows_test (id INTEGER PRIMARY KEY)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("CREATE TABLE batches (id INTEGER PRIMARY KEY, status TEXT NOT NULL, records_json TEXT NOT NULL)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO rows_test VALUES(1),(2)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO batches VALUES(1,'active','[]')")
                .execute(&pool)
                .await
                .unwrap();
            let mut first_delete = statement("DELETE FROM rows_test WHERE id=1", vec![]);
            first_delete.expected_rows = Some(1);
            let mut second_delete = statement("DELETE FROM rows_test WHERE id=2", vec![]);
            second_delete.expected_rows = Some(1);
            // 批次在事务前被另一个窗口改写：条件更新命中 0 行，必须整批回滚。
            let mut stale_update = statement(
                "UPDATE batches SET status='undone' WHERE id=1 AND status='active' AND records_json=$1",
                vec!["[\"changed\"]".into()],
            );
            stale_update.expected_rows = Some(1);
            let result = execute_batch(
                &pool,
                vec![first_delete, second_delete, stale_update],
            )
            .await;
            assert!(result.is_err());
            let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM rows_test")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(count, 2);
            let status: String = sqlx::query_scalar("SELECT status FROM batches WHERE id=1")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(status, "active");
        });
    }

    #[test]
    fn expected_rows_zero_confirms_an_empty_result_and_matches_on_success() {
        tauri::async_runtime::block_on(async {
            let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
            sqlx::query("CREATE TABLE rows_test (id INTEGER PRIMARY KEY)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO rows_test VALUES(1)")
                .execute(&pool)
                .await
                .unwrap();
            let mut expect_zero = statement("DELETE FROM rows_test WHERE id=99", vec![]);
            expect_zero.expected_rows = Some(0);
            let mut toggle = statement("UPDATE rows_test SET id=2 WHERE id=1", vec![]);
            toggle.expected_rows = Some(1);
            execute_batch(&pool, vec![expect_zero, toggle])
                .await
                .unwrap();
            let id: i64 = sqlx::query_scalar("SELECT id FROM rows_test")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(id, 2);
        });
    }

    #[test]
    fn failed_import_restores_deleted_rows_and_settings() {
        tauri::async_runtime::block_on(async {
            let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
            sqlx::query("CREATE TABLE records (id TEXT PRIMARY KEY, title TEXT NOT NULL)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("CREATE TABLE meta (value TEXT NOT NULL)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO records VALUES ('old', 'original')")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO meta VALUES ('original settings')")
                .execute(&pool)
                .await
                .unwrap();
            let result = execute_batch(
                &pool,
                vec![
                    statement("DELETE FROM records", vec![]),
                    statement("UPDATE meta SET value = 'changed'", vec![]),
                    statement(
                        "INSERT INTO records VALUES ($1, $2)",
                        vec!["new".into(), "valid".into()],
                    ),
                    statement(
                        "INSERT INTO records VALUES ($1, $2)",
                        vec!["bad".into(), Value::Null],
                    ),
                ],
            )
            .await;
            assert!(result.is_err());
            let rows: Vec<(String, String)> = sqlx::query_as("SELECT * FROM records")
                .fetch_all(&pool)
                .await
                .unwrap();
            assert_eq!(rows, vec![("old".into(), "original".into())]);
            let value: (String,) = sqlx::query_as("SELECT value FROM meta")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(value.0, "original settings");
        });
    }

    #[test]
    fn clear_rolls_back_on_failure_and_commits_on_success() {
        tauri::async_runtime::block_on(async {
            let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
            sqlx::query("CREATE TABLE records (id INTEGER)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO records VALUES (1)")
                .execute(&pool)
                .await
                .unwrap();
            assert!(execute_batch(
                &pool,
                vec![
                    statement("DELETE FROM records", vec![]),
                    statement("DELETE FROM missing", vec![])
                ]
            )
            .await
            .is_err());
            let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM records")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(count.0, 1);
            execute_batch(&pool, vec![statement("DELETE FROM records", vec![])])
                .await
                .unwrap();
            let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM records")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(count.0, 0);
        });
    }
}
