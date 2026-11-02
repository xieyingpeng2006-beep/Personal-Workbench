use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};

// 配置驱动（不硬编码价格；模型名变更时改这一处即可）
const BASE_URL: &str = "https://api.deepseek.com";
const MODEL: &str = "deepseek-flash";

#[derive(Clone, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct ChatOptions {
    model: String,
    effort: String,
    provider: Option<String>,
}
impl Default for ChatOptions {
    fn default() -> Self {
        Self {
            model: MODEL.into(),
            effort: "none".into(),
            provider: None,
        }
    }
}
impl ChatOptions {
    fn usage_model(&self) -> String {
        match self.provider.as_deref() {
            None | Some("deepseek") => self.model.clone(),
            Some(p) => format!("{p}/{}", self.model),
        }
    }
    fn validate(&self) -> Result<(), String> {
        let provider = crate::llm_providers::provider(self.provider.as_deref())?;
        if self.model.is_empty()
            || self.model.len() > 128
            || !self.model.as_bytes()[0].is_ascii_alphanumeric()
            || !self
                .model
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-._/".contains(&c))
        {
            return Err("无效的模型名称".into());
        }
        if !["none", "low", "high", "max"].contains(&self.effort.as_str()) {
            return Err("不支持的思考强度".into());
        }
        if provider != "deepseek" && self.effort != "none" {
            let spec = crate::llm_catalog::reasoning(provider, &self.model)
                .ok_or("该自定义模型尚无已验证的思考档位，请使用模型默认")?;
            if spec == "glm-high-max" && self.effort == "low" {
                return Err("此模型仅支持 high / Max".into());
            }
        }
        Ok(())
    }
    fn body(&self, messages: Vec<serde_json::Value>) -> Result<serde_json::Value, String> {
        self.validate()?;
        let p = crate::llm_providers::provider(self.provider.as_deref())?;
        let mut body = serde_json::json!({"model":self.model,"messages":messages});
        if p == "deepseek"
            && (self.effort != "none"
                || crate::llm_catalog::reasoning(p, &self.model) == Some("deepseek"))
        {
            body["thinking"] =
                serde_json::json!({"type":if self.effort=="none" {"disabled"} else {"enabled"}});
            body["reasoning_effort"] = self.effort.clone().into();
        } else if self.effort != "none" {
            let spec =
                crate::llm_catalog::reasoning(p, &self.model).ok_or("此模型请使用默认思考参数")?;
            let effort = if spec == "qwen38" {
                match self.effort.as_str() {
                    "low" => "low",
                    "high" => "medium",
                    _ => "xhigh",
                }
            } else {
                &self.effort
            };
            body["reasoning_effort"] = effort.into();
            if spec.starts_with("glm") {
                body["thinking"] = serde_json::json!({"type":"enabled"});
            }
            if spec == "qwen38" {
                body["enable_thinking"] = true.into();
            }
        }
        Ok(body)
    }

    fn stream_body(
        &self,
        messages: Vec<serde_json::Value>,
        tools: Vec<serde_json::Value>,
    ) -> Result<serde_json::Value, String> {
        let mut body = self.body(messages)?;
        if !tools.is_empty() {
            body["tools"] = tools.into();
            body["tool_choice"] = "auto".into();
        }
        body["stream"] = true.into();
        if self.provider.as_deref() != Some("glm") {
            body["stream_options"] = serde_json::json!({"include_usage":true});
        }
        Ok(body)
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
            .bind(uuid::Uuid::new_v4().to_string()).bind(options.usage_model()).bind(&options.effort)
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
pub async fn deepseek_models(
    app: tauri::AppHandle,
    provider: Option<String>,
) -> Result<Vec<serde_json::Value>, String> {
    crate::llm_catalog::models(&app, crate::llm_providers::provider(provider.as_deref())?).await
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

fn read_key(app: &tauri::AppHandle) -> Result<String, String> {
    crate::llm_providers::connection(app, "deepseek").map(|(_, key)| key)
}

fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
}

fn completion_request(
    base: &str,
    key: &str,
    body: &serde_json::Value,
) -> Result<reqwest::RequestBuilder, String> {
    Ok(build_client()?
        .post(format!("{base}/chat/completions"))
        .bearer_auth(key)
        .timeout(std::time::Duration::from_secs(600))
        .json(body))
}

#[tauri::command]
pub fn save_api_key(
    app: tauri::AppHandle,
    key: String,
    provider: Option<String>,
    region: Option<String>,
    workspace: Option<String>,
) -> Result<(), String> {
    crate::llm_providers::save(
        &app,
        crate::llm_providers::provider(provider.as_deref())?,
        key.trim(),
        region.as_deref().unwrap_or("cn"),
        workspace.as_deref().unwrap_or("").trim(),
    )
}

#[tauri::command]
pub fn has_api_key(app: tauri::AppHandle, provider: Option<String>) -> Result<bool, String> {
    crate::llm_providers::configured(&app, crate::llm_providers::provider(provider.as_deref())?)
}

#[tauri::command]
pub fn delete_api_key(app: tauri::AppHandle, provider: Option<String>) -> Result<(), String> {
    crate::llm_providers::delete(&app, crate::llm_providers::provider(provider.as_deref())?)
}

#[tauri::command]
pub async fn test_connection(
    app: tauri::AppHandle,
    options: Option<ChatOptions>,
) -> Result<String, String> {
    let started = std::time::Instant::now();
    let options = options.unwrap_or_default();
    let mut body = options.body(vec![serde_json::json!({"role":"user","content":"ping"})])?;
    body["max_tokens"] = 16.into();
    body["stream"] = false.into();
    let (base, key) = crate::llm_providers::connection(
        &app,
        crate::llm_providers::provider(options.provider.as_deref())?,
    )?;
    let resp = completion_request(&base, &key, &body)?
        .timeout(std::time::Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| format!("网络错误: {}", e))?;
    let status = resp.status();
    if status.is_success() {
        let data: serde_json::Value = resp.json().await.map_err(|_| "连接响应解析失败")?;
        if !data["choices"][0]["message"].is_object() {
            return Err("连接响应缺少有效消息".into());
        }
        let usage = crate::sse::parse_usage(&data["usage"]);
        let warning = record_usage(&app, &options, usage, started.elapsed()).await;
        Ok(warning.map_or_else(|| "连接成功".to_string(), |w| format!("连接成功；{w}")))
    } else {
        Err(format!(
            "HTTP {}：请检查地域、模型权限、密钥及额度",
            status.as_u16()
        ))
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
    options.validate()?;
    let (base, key) = crate::llm_providers::connection(
        &app,
        crate::llm_providers::provider(options.provider.as_deref())?,
    )?;
    let msgs: Vec<serde_json::Value> = messages
        .iter()
        .map(|m| serde_json::json!({ "role": m.role, "content": m.content }))
        .collect();
    let resp = completion_request(&base, &key, &options.body(msgs)?)?
        .send()
        .await
        .map_err(|e| format!("网络错误: {}", e))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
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
    let body = options.stream_body(messages, tools)?;
    let p = crate::llm_providers::provider(options.provider.as_deref())?;
    let (base, key) = crate::llm_providers::connection(app, p)?;
    let mut response = completion_request(&base, &key, &body)?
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
    #[tokio::test]
    async fn provider_transport_uses_bearer_and_decodes_real_loopback_sse() {
        use std::io::{Read, Write};
        for (provider, model) in [
            ("kimi", "kimi-k3.1-pro"),
            ("glm", "glm-5.3"),
            ("qwen", "qwen3.7-plus"),
        ] {
            let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let base = format!("http://{}/v1", server.local_addr().unwrap());
            let task = std::thread::spawn(move || {
                let (mut socket, _) = server.accept().unwrap();
                socket
                    .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                    .unwrap();
                let mut bytes = Vec::new();
                let mut buf = [0u8; 4096];
                let (split, length) = loop {
                    let n = socket.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                    if let Some(split) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        let headers = String::from_utf8_lossy(&bytes[..split]).to_lowercase();
                        let length = headers
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap()
                            .parse::<usize>()
                            .unwrap();
                        break (split + 4, length);
                    }
                };
                while bytes.len() < split + length {
                    let n = socket.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                }
                let headers = String::from_utf8_lossy(&bytes[..split]).to_lowercase();
                assert!(headers.starts_with("post /v1/chat/completions "));
                assert!(headers.contains("authorization: bearer synthetic-wire-key\r\n"));
                assert!(!headers.contains("x-api-key"));
                let body: serde_json::Value =
                    serde_json::from_slice(&bytes[split..split + length]).unwrap();
                assert_eq!(body["model"], model);
                assert!(body.get("thinking").is_none());
                assert!(body.get("reasoning_effort").is_none());
                assert_eq!(body["messages"][0]["tool_call_id"], "call1");
                let sse="data: {\"choices\":[{\"delta\":{\"content\":\"完成\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":11,\"completion_tokens\":3}}\n\ndata: [DONE]\n\n";
                write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",sse.len(),sse).unwrap();
            });
            let options = ChatOptions {
                provider: Some(provider.into()),
                model: model.into(),
                effort: "none".into(),
            };
            let body=options.stream_body(vec![serde_json::json!({"role":"tool","tool_call_id":"call1","content":"result"})],vec![]).unwrap();
            let mut response = completion_request(&base, "synthetic-wire-key", &body)
                .unwrap()
                .send()
                .await
                .unwrap();
            assert!(response.status().is_success());
            let mut decoder = crate::sse::Decoder::default();
            let mut completion = crate::sse::Completion::default();
            while let Some(chunk) = response.chunk().await.unwrap() {
                for event in decoder.push(&chunk).unwrap() {
                    completion.accept(&event).unwrap();
                }
            }
            for event in decoder.finish().unwrap() {
                completion.accept(&event).unwrap();
            }
            assert!(completion.done);
            assert_eq!(completion.content, "完成");
            assert_eq!(completion.usage, (11, 3));
            task.join().unwrap();
        }
    }
    #[test]
    fn providers_keep_tool_context_without_deepseek_parameters() {
        for (p, model) in [
            ("kimi", "kimi-k3.1-pro"),
            ("glm", "glm-5.3"),
            ("qwen", "qwen3.7-plus"),
        ] {
            let options = ChatOptions {
                provider: Some(p.into()),
                model: model.into(),
                effort: "none".into(),
            };
            let messages = vec![
                serde_json::json!({"role":"assistant","content":"","reasoning_content":"thinking","tool_calls":[{"id":"call1","type":"function","function":{"name":"query","arguments":"{}"}}]}),
                serde_json::json!({"role":"tool","tool_call_id":"call1","content":"result"}),
            ];
            let tools = vec![
                serde_json::json!({"type":"function","function":{"name":"query","parameters":{"type":"object"}}}),
            ];
            let body = options
                .stream_body(messages.clone(), tools.clone())
                .unwrap();
            assert_eq!(body["model"], model);
            assert_eq!(body["messages"], serde_json::json!(messages));
            assert_eq!(body["tools"], serde_json::json!(tools));
            assert_eq!(body["stream"], true);
            assert!(body.get("reasoning_effort").is_none());
            assert!(body.get("thinking").is_none());
            assert_eq!(body.get("stream_options").is_some(), p != "glm");
            assert_eq!(options.usage_model(), format!("{p}/{model}"));
            assert!(options
                .stream_body(vec![], vec![])
                .unwrap()
                .get("tools")
                .is_none());
            assert_eq!(
                ChatOptions {
                    effort: "max".into(),
                    ..options
                }
                .body(vec![])
                .is_ok(),
                p != "qwen"
            );
        }
        assert!(ChatOptions {
            provider: Some("invalid".into()),
            ..Default::default()
        }
        .body(vec![])
        .is_err());
    }
    #[test]
    fn automatic_flash_uses_stable_alias_and_explicit_non_thinking() {
        let body = ChatOptions::default().body(vec![]).unwrap();
        assert_eq!(body["model"], "deepseek-flash");
        assert_eq!(body["thinking"]["type"], "disabled");
        assert_eq!(body["reasoning_effort"], "none");
        assert!(body.get("max_tokens").is_none());
    }
    #[test]
    fn provider_efforts_match_official_wire_values_and_unknown_models_keep_defaults() {
        for (p, id) in [
            ("kimi", "kimi-k3.1-pro"),
            ("glm", "glm-5.3-flash"),
            ("qwen", "qwen3.8-flash"),
        ] {
            for effort in ["low", "high", "max"] {
                let body = ChatOptions {
                    provider: Some(p.into()),
                    model: id.into(),
                    effort: effort.into(),
                }
                .body(vec![])
                .unwrap();
                let expected = if p == "qwen" {
                    match effort {
                        "high" => "medium",
                        "max" => "xhigh",
                        _ => "low",
                    }
                } else {
                    effort
                };
                assert_eq!(body["reasoning_effort"], expected);
                if p == "kimi" {
                    assert!(body.get("thinking").is_none());
                }
                if p == "glm" {
                    assert_eq!(body["thinking"]["type"], "enabled");
                }
                if p == "qwen" {
                    assert_eq!(body["enable_thinking"], true);
                    assert!(body.get("thinking_budget").is_none());
                }
            }
        }
        assert!(ChatOptions {
            provider: Some("glm".into()),
            model: "glm-5.2".into(),
            effort: "low".into()
        }
        .body(vec![])
        .is_err());
        let custom = ChatOptions {
            provider: Some("qwen".into()),
            model: "other/old-model".into(),
            effort: "none".into(),
        }
        .body(vec![])
        .unwrap();
        assert!(custom.get("reasoning_effort").is_none());
        let legacy = ChatOptions {
            provider: None,
            model: "deepseek-chat".into(),
            effort: "none".into(),
        }
        .body(vec![])
        .unwrap();
        assert!(legacy.get("thinking").is_none());
        assert!(legacy.get("reasoning_effort").is_none());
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
                provider: None,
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
            effort: "none".into(),
            provider: None,
        }
        .body(vec![])
        .is_err());
        assert!(ChatOptions {
            model: MODEL.into(),
            effort: "medium".into(),
            provider: None,
        }
        .body(vec![])
        .is_err());
        assert!(serde_json::from_value::<ChatOptions>(
            serde_json::json!({"model":MODEL,"endpoint":"other"})
        )
        .is_err());
    }
}
