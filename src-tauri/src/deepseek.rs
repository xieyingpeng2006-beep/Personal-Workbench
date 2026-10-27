use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{Emitter, Manager};

// 配置驱动（不硬编码价格；模型名变更时改这一处即可）
const BASE_URL: &str = "https://api.deepseek.com";
const MODEL: &str = "deepseek-flash";

#[derive(Clone, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct ChatOptions {
    model: String,
    effort: String,
}
impl Default for ChatOptions {
    fn default() -> Self {
        Self {
            model: MODEL.into(),
            effort: "none".into(),
        }
    }
}
impl ChatOptions {
    fn validate(&self) -> Result<(), String> {
        if !self.model.starts_with("deepseek-")
            || self.model.len() <= 9
            || self.model.len() > 89
            || !self
                .model
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
        {
            return Err("无效的 DeepSeek 模型名称".into());
        }
        if !["none", "low", "high", "max"].contains(&self.effort.as_str()) {
            return Err("不支持的思考强度".into());
        }
        Ok(())
    }
    fn body(&self, messages: Vec<serde_json::Value>) -> Result<serde_json::Value, String> {
        self.validate()?;
        // The official stable alias follows new Flash releases without pinning a dated model.
        // Keep server output budgets: 8K without thinking, 64K/128K when thinking.
        Ok(
            serde_json::json!({ "model": self.model, "messages": messages,
            "thinking": { "type": if self.effort == "none" { "disabled" } else { "enabled" } },
            "reasoning_effort": self.effort }),
        )
    }
}

async fn record_usage(
    app: &tauri::AppHandle,
    options: &ChatOptions,
    usage: Option<(i64, i64)>,
    elapsed: std::time::Duration,
) -> Option<String> {
    let Some(usage) = usage else {
        return Some("服务未返回本次用量，统计未包含本次消耗".into());
    };
    let result = async {
        let pool = crate::persistence::database_pool(&app.state::<tauri_plugin_sql::DbInstances>()).await?;
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as i64;
        sqlx::query("INSERT INTO llm_usage (id, model, profile, token_in, token_out, latency_ms, ok, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)")
            .bind(uuid::Uuid::new_v4().to_string()).bind(&options.model).bind(&options.effort)
            .bind(usage.0.max(0)).bind(usage.1.max(0)).bind(elapsed.as_millis() as i64).bind(now)
            .execute(&pool).await.map_err(|e| e.to_string())?;
        let _ = app.emit("llm-usage-updated", ());
        Ok::<(), String>(())
    }.await;
    result
        .err()
        .map(|_| "本次回答已完成，但用量保存失败；统计未包含本次消耗".into())
}

#[tauri::command]
pub async fn deepseek_models(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    let response = build_client()?
        .get(format!("{BASE_URL}/models"))
        .bearer_auth(read_key(&app)?)
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "模型目录连接失败")?;
    if !response.status().is_success() {
        return Err(format!("模型目录 HTTP {}", response.status().as_u16()));
    }
    let data: serde_json::Value = response.json().await.map_err(|_| "模型目录解析失败")?;
    data["data"]
        .as_array()
        .cloned()
        .ok_or_else(|| "模型目录格式无效".into())
}

#[derive(Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Serialize)]
pub struct Usage {
    pub token_in: i64,
    pub token_out: i64,
}

#[derive(Serialize)]
pub struct ChatResponse {
    pub content: String,
    pub reasoning: String,
    pub usage: Usage,
    pub usage_warning: Option<String>,
}

fn key_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| format!("配置目录不可用: {e}"))?
        .join("deepseek.key"))
}

fn read_key(app: &tauri::AppHandle) -> Result<String, String> {
    let key =
        crate::files::read_optional(&key_file(app)?)?.ok_or("未配置 API Key，请在设置中填写")?;
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("API Key 为空，请在设置中填写".into());
    }
    Ok(key)
}

fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
}

#[tauri::command]
pub fn save_api_key(app: tauri::AppHandle, key: String) -> Result<(), String> {
    let p = key_file(&app)?;
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    crate::files::atomic_write(&p, key.trim().as_bytes())
}

#[tauri::command]
pub fn has_api_key(app: tauri::AppHandle) -> Result<bool, String> {
    Ok(crate::files::read_optional(&key_file(&app)?)?.is_some_and(|key| !key.trim().is_empty()))
}

#[tauri::command]
pub fn delete_api_key(app: tauri::AppHandle) -> Result<(), String> {
    let p = key_file(&app)?;
    match std::fs::remove_file(&p) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("删除密钥失败: {e}")),
    }
}

#[tauri::command]
pub async fn test_connection(app: tauri::AppHandle) -> Result<String, String> {
    let started = std::time::Instant::now();
    let key = read_key(&app)?;
    let resp = build_client()?
        .post(format!("{}/chat/completions", BASE_URL))
        .header("Authorization", format!("Bearer {}", key))
        .json(&serde_json::json!({
            "model": MODEL,
            "messages": [{"role": "user", "content": "ping"}],
            "max_tokens": 8,
            "thinking": {"type": "disabled"},
            "stream": false
        }))
        .send()
        .await
        .map_err(|e| format!("网络错误: {}", e))?;
    let status = resp.status();
    if status.is_success() {
        let data: serde_json::Value = resp.json().await.map_err(|_| "连接响应解析失败")?;
        let usage = crate::sse::parse_usage(&data["usage"]);
        let warning = record_usage(&app, &ChatOptions::default(), usage, started.elapsed()).await;
        Ok(warning.map_or_else(|| "连接成功".to_string(), |w| format!("连接成功；{w}")))
    } else {
        let body = resp
            .text()
            .await
            .map_err(|e| format!("读取错误响应失败: {e}"))?;
        Err(format!("HTTP {}: {}", status.as_u16(), body))
    }
}

/// 查询 DeepSeek 账户余额（宠物 FR-06：客户端直连，Key 不出 Rust 侧）
async fn get_balance_impl(app: tauri::AppHandle) -> Result<String, String> {
    let key = read_key(&app)?;
    let resp = build_client()?
        .get(format!("{}/user/balance", BASE_URL))
        .header("Authorization", format!("Bearer {}", key))
        .send()
        .await
        .map_err(|e| format!("网络错误: {}", e))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let info = data["balance_infos"]
        .as_array()
        .and_then(|a| a.first())
        .ok_or("余额信息为空")?;
    let currency = info["currency"].as_str().unwrap_or("CNY").to_string();
    let total = info["total_balance"].as_str().unwrap_or("0").to_string();
    let sym = if currency == "CNY" {
        "¥".to_string()
    } else {
        format!("{} ", currency)
    };
    Ok(format!("{}{}", sym, total))
}

#[tauri::command]
pub async fn chat(
    app: tauri::AppHandle,
    messages: Vec<ChatMessage>,
    options: Option<ChatOptions>,
) -> Result<ChatResponse, String> {
    let started = std::time::Instant::now();
    let options = options.unwrap_or_default();
    let key = read_key(&app)?;
    let msgs: Vec<serde_json::Value> = messages
        .iter()
        .map(|m| serde_json::json!({ "role": m.role, "content": m.content }))
        .collect();
    let resp = build_client()?
        .post(format!("{}/chat/completions", BASE_URL))
        .header("Authorization", format!("Bearer {}", key))
        .timeout(std::time::Duration::from_secs(600))
        .json(&options.body(msgs)?)
        .send()
        .await
        .map_err(|e| format!("网络错误: {}", e))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp
            .text()
            .await
            .map_err(|e| format!("读取错误响应失败: {e}"))?;
        return Err(format!("HTTP {}: {}", status.as_u16(), body));
    }
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let content = data["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let reasoning = data["choices"][0]["message"]["reasoning_content"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let token_in = data["usage"]["prompt_tokens"].as_i64().unwrap_or(0);
    let token_out = data["usage"]["completion_tokens"].as_i64().unwrap_or(0);
    let usage_warning = record_usage(
        &app,
        &options,
        crate::sse::parse_usage(&data["usage"]),
        started.elapsed(),
    )
    .await;
    Ok(ChatResponse {
        content,
        reasoning,
        usage_warning,
        usage: Usage {
            token_in,
            token_out,
        },
    })
}

#[tauri::command]
pub async fn chat_stream(
    app: tauri::AppHandle,
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: String,
    messages: Vec<serde_json::Value>,
    tools: Vec<serde_json::Value>,
    options: Option<ChatOptions>,
) -> Result<(), String> {
    let result = requests
        .run(
            window.label(),
            Some(request_id.clone()),
            stream(
                &app,
                &window,
                &request_id,
                messages,
                tools,
                options.unwrap_or_default(),
            ),
        )
        .await;
    if let Err(error) = &result {
        window.emit("agent-error", serde_json::json!({ "requestId": request_id, "error": error, "cancelled": error == "请求已取消" }))
            .map_err(|e| format!("{error}; 发送错误事件失败: {e}"))?;
    }
    result
}

async fn stream(
    app: &tauri::AppHandle,
    window: &tauri::Window,
    request_id: &str,
    messages: Vec<serde_json::Value>,
    tools: Vec<serde_json::Value>,
    options: ChatOptions,
) -> Result<(), String> {
    let started = std::time::Instant::now();
    let key = read_key(app)?;
    let mut body = options.body(messages)?;
    body["tools"] = tools.into();
    body["tool_choice"] = "auto".into();
    body["stream"] = true.into();
    body["stream_options"] = serde_json::json!({ "include_usage": true });
    let mut response = build_client()?
        .post(format!("{BASE_URL}/chat/completions"))
        .bearer_auth(key)
        .timeout(std::time::Duration::from_secs(600))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("网络错误: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status().as_u16()));
    }
    let mut decoder = crate::sse::Decoder::default();
    let mut completion = crate::sse::Completion::default();
    loop {
        let chunk = response
            .chunk()
            .await
            .map_err(|e| format!("流式读取失败: {e}"))?;
        let events = match &chunk {
            Some(bytes) => decoder.push(bytes)?,
            None => decoder.finish()?,
        };
        for event in events {
            if let Some(delta) = completion.accept(&event)? {
                window
                    .emit(
                        "agent-delta",
                        serde_json::json!({ "requestId": request_id, "delta": delta }),
                    )
                    .map_err(|e| format!("发送增量事件失败: {e}"))?;
            }
        }
        if completion.done {
            break;
        }
        if chunk.is_none() {
            return Err("流式响应提前结束，未收到完成标记".into());
        }
    }
    let usage_warning = record_usage(
        app,
        &options,
        completion.usage_received.then_some(completion.usage),
        started.elapsed(),
    )
    .await;
    window.emit("agent-done", serde_json::json!({ "requestId": request_id, "content": completion.content, "reasoning_content": completion.reasoning, "finish_reason": completion.finish_reason, "model": options.model, "effort": options.effort, "usage_warning": usage_warning, "tool_calls": completion.tools.into_values().collect::<Vec<_>>(), "usage": { "token_in": completion.usage.0, "token_out": completion.usage.1 } }))
        .map_err(|e| format!("发送完成事件失败: {e}"))
}

#[tauri::command]
pub async fn get_balance(
    app: tauri::AppHandle,
    window: tauri::Window,
    requests: tauri::State<'_, crate::requests::Requests>,
    request_id: Option<String>,
) -> Result<String, String> {
    requests
        .run(window.label(), request_id, get_balance_impl(app))
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn automatic_flash_uses_stable_alias_and_explicit_non_thinking() {
        let body = ChatOptions::default().body(vec![]).unwrap();
        assert_eq!(body["model"], "deepseek-flash");
        assert_eq!(body["thinking"]["type"], "disabled");
        assert_eq!(body["reasoning_effort"], "none");
        assert!(body.get("max_tokens").is_none());
    }
    #[test]
    fn selected_model_and_all_official_efforts_reach_the_wire() {
        for effort in ["low", "high", "max"] {
            let messages = vec![
                serde_json::json!({"role":"assistant", "reasoning_content":"context", "content":"", "tool_calls":[]}),
            ];
            let body = ChatOptions {
                model: "deepseek-v4-pro".into(),
                effort: effort.into(),
            }
            .body(messages)
            .unwrap();
            assert_eq!(body["model"], "deepseek-v4-pro");
            assert_eq!(body["thinking"]["type"], "enabled");
            assert_eq!(body["reasoning_effort"], effort);
            assert_eq!(body["messages"][0]["reasoning_content"], "context");
        }
    }
    #[test]
    fn rejects_invalid_options_instead_of_silently_changing_models() {
        assert!(ChatOptions {
            model: "https://other/model".into(),
            effort: "none".into()
        }
        .body(vec![])
        .is_err());
        assert!(ChatOptions {
            model: MODEL.into(),
            effort: "medium".into()
        }
        .body(vec![])
        .is_err());
        assert!(serde_json::from_value::<ChatOptions>(
            serde_json::json!({"model":MODEL,"endpoint":"other"})
        )
        .is_err());
    }
}
