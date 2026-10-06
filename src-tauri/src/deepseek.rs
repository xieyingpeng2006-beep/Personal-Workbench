use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{Emitter, Manager};

// 配置驱动（不硬编码价格；模型名变更时改这一处即可）
const BASE_URL: &str = "https://api.deepseek.com";
const MODEL: &str = "deepseek-flash";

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
}

#[derive(Serialize)]
pub struct ToolResponse {
    pub content: Option<String>,
    pub reasoning: String,
    pub tool_calls: Vec<serde_json::Value>,
    pub usage: Usage,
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
    let key = read_key(&app)?;
    let resp = build_client()?
        .post(format!("{}/chat/completions", BASE_URL))
        .header("Authorization", format!("Bearer {}", key))
        .json(&serde_json::json!({
            "model": MODEL,
            "messages": [{"role": "user", "content": "ping"}],
            "max_tokens": 8,
            "stream": false
        }))
        .send()
        .await
        .map_err(|e| format!("网络错误: {}", e))?;
    let status = resp.status();
    if status.is_success() {
        Ok("连接成功".to_string())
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
) -> Result<ChatResponse, String> {
    let key = read_key(&app)?;
    let msgs: Vec<serde_json::Value> = messages
        .iter()
        .map(|m| serde_json::json!({ "role": m.role, "content": m.content }))
        .collect();
    let resp = build_client()?
        .post(format!("{}/chat/completions", BASE_URL))
        .header("Authorization", format!("Bearer {}", key))
        .json(&serde_json::json!({
            "model": MODEL,
            "messages": msgs,
            "stream": false,
            "max_tokens": 2048
        }))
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
    Ok(ChatResponse {
        content,
        reasoning,
        usage: Usage {
            token_in,
            token_out,
        },
    })
}

/// 带工具调用的对话（S1 工具档：fast + tools + thinking disabled）。
/// messages 为 OpenAI 格式的完整历史（含 tool_calls / tool 结果），tools 为函数定义数组。
#[tauri::command]
pub async fn chat_with_tools(
    app: tauri::AppHandle,
    messages: Vec<serde_json::Value>,
    tools: Vec<serde_json::Value>,
) -> Result<ToolResponse, String> {
    let key = read_key(&app)?;
    let resp = build_client()?
        .post(format!("{}/chat/completions", BASE_URL))
        .header("Authorization", format!("Bearer {}", key))
        .json(&serde_json::json!({
            "model": MODEL,
            "messages": messages,
            "tools": tools,
            "tool_choice": "auto",
            "thinking": { "type": "disabled" },
            "stream": false,
            "max_tokens": 2048
        }))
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
        .map(|s| s.to_string());
    let reasoning = data["choices"][0]["message"]["reasoning_content"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let tool_calls = data["choices"][0]["message"]["tool_calls"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let token_in = data["usage"]["prompt_tokens"].as_i64().unwrap_or(0);
    let token_out = data["usage"]["completion_tokens"].as_i64().unwrap_or(0);
    Ok(ToolResponse {
        content,
        reasoning,
        tool_calls,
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
) -> Result<(), String> {
    let result = requests
        .run(
            window.label(),
            Some(request_id.clone()),
            stream(&app, &window, &request_id, messages, tools),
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
) -> Result<(), String> {
    let key = read_key(app)?;
    let mut response = build_client()?.post(format!("{BASE_URL}/chat/completions"))
        .bearer_auth(key)
        .json(&serde_json::json!({ "model": MODEL, "messages": messages, "tools": tools, "tool_choice": "auto", "thinking": { "type": "disabled" }, "stream": true, "stream_options": { "include_usage": true }, "max_tokens": 2048 }))
        .send().await.map_err(|e| format!("网络错误: {e}"))?;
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
    window.emit("agent-done", serde_json::json!({ "requestId": request_id, "content": completion.content, "tool_calls": completion.tools.into_values().collect::<Vec<_>>(), "usage": { "token_in": completion.usage.0, "token_out": completion.usage.1 } }))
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
