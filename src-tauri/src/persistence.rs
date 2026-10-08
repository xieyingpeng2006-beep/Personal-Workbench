use serde::Deserialize;
use serde_json::Value;
use sqlx::SqlitePool;
use tauri_plugin_sql::{DbInstances, DbPool};

#[derive(Deserialize)]
pub struct Statement {
    query: String,
    values: Vec<Value>,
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
        if let Err(error) = query.execute(&mut *transaction).await {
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
        }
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
