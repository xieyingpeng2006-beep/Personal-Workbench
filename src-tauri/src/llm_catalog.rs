//! Live model catalogs; public documentation requests never carry an API key.
use serde_json::{json, Value};
use std::time::Duration;
use crate::custom_protocol::Protocol;
fn snapshot() -> &'static Value {
    static DATA: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/lib/agentModelCatalog.json"))
            .expect("bundled model catalog")
    })
}
pub fn reasoning(provider: &str, model: &str) -> Option<&'static str> {
    snapshot()[provider]
        .as_array()?
        .iter()
        .find(|v| v["id"] == model)?["reasoning"]
        .as_str()
}
pub fn supports_model_effort(provider: &str, model: &str, effort: &str) -> bool {
    snapshot()[provider].as_array().is_some_and(|models| {
        models.iter().any(|entry| {
            entry["id"] == model
                && entry["levels"]
                    .as_array()
                    .is_some_and(|levels| levels.iter().any(|level| level == effort))
        })
    })
}
fn client(local: bool) -> Result<reqwest::Client, String> {
    let builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15));
    let builder = if local { builder.no_proxy() } else { builder };
    builder.build().map_err(|_| "无法创建模型目录连接".into())
}
async fn text(mut response: reqwest::Response) -> Result<String, String> {
    if !response.status().is_success() {
        return Err(format!("模型目录 HTTP {}", response.status().as_u16()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "模型目录读取失败")? {
        if bytes.len() + chunk.len() > 4 * 1024 * 1024 {
            return Err("模型目录过大".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|_| "模型目录编码无效".into())
}
fn documented_models(provider: &str, source: &str) -> Result<Vec<Value>, String> {
    let pattern = if provider == "glm" {
        r"(?i)\bglm-\d+(?:\.\d+)?(?:v)?(?:-[a-z0-9]+)*\b"
    } else {
        r"(?i)\bqwen\d*(?:\.\d+)?-(?:[a-z0-9]+-)*[a-z0-9]+\b"
    };
    let regex = regex::Regex::new(pattern).map_err(|_| "模型目录规则无效")?;
    let mut ids = std::collections::BTreeSet::new();
    let rows = regex
        .find_iter(source)
        .filter_map(|m| {
            let id = m.as_str().to_ascii_lowercase();
            if id.len() > 128
                || ["image", "tts", "asr", "audio", "omni", "embedding"]
                    .iter()
                    .any(|x| id.contains(x))
                || !ids.insert(id.clone())
            {
                return None;
            }
            Some(json!({"id":id,"catalog_source":"docs"}))
        })
        .take(512)
        .collect::<Vec<_>>();
    if rows.is_empty() {
        Err("官方模型文档结构已变化，保留已有目录".into())
    } else {
        Ok(rows)
    }
}
async fn docs(provider: &str, glm_global: bool) -> Result<Vec<Value>, String> {
    let url = if provider == "glm" {
        if glm_global {
            "https://docs.z.ai/guides/overview/overview.md"
        } else {
            "https://docs.bigmodel.cn/cn/guide/start/model-overview.md"
        }
    } else {
        "https://platform.qianwenai.com/docs/api-reference/chat/openai-chat.md"
    };
    let response = client(false)?
        .get(url)
        .send()
        .await
        .map_err(|_| "官方模型文档连接失败")?;
    documented_models(provider, &text(response).await?)
}
fn qwen_page(data: &Value) -> Result<(Vec<Value>, usize), String> {
    let rows = data["output"]["models"]
        .as_array()
        .ok_or("千问模型目录格式无效")?;
    let total = data["output"]["total"]
        .as_u64()
        .ok_or("千问模型目录缺少总数")? as usize;
    let normalized=rows.iter().map(|m| {
        let modalities=m["inference_metadata"]["request_modality"].as_array().map(|a|a.iter().filter_map(|x|x.as_str().map(str::to_ascii_lowercase)).collect::<Vec<_>>());
        let mut row=json!({"id":m["model"],"name":m["name"],"context_length":m["model_info"]["context_window"]});
        if let Some(input)=modalities {row["input_modalities"]=json!(input);}
        if let Some(output)=m["inference_metadata"]["response_modality"].as_array() {row["output_modalities"]=json!(output.iter().filter_map(|x|x.as_str().map(str::to_ascii_lowercase)).collect::<Vec<_>>());}
        row
    }).collect();
    Ok((normalized, total))
}
async fn fetch_models(app: &tauri::AppHandle, provider: &str) -> Result<Vec<Value>, String> {
    if provider == "glm" {
        let config = crate::llm_providers::llm_provider_config(app.clone(), provider.into())?;
        return docs(provider, config["region"] == "global").await;
    }
    let (base, key, protocol) = crate::llm_providers::api_connection(app, provider)?;
    let http = if provider == "custom" {
        crate::llm_providers::resolved_client(&base, Duration::from_secs(15)).await?
    } else {
        client(base.starts_with("http://"))?
    };
    let url = format!("{base}/models");
    if protocol == Protocol::Messages {
        let mut all = Vec::new();
        let mut after = String::new();
        for _ in 0..6 {
            let mut request = protocol.authenticate(http.get(&url), &key).query(&[("limit", "100")]);
            if !after.is_empty() { request = request.query(&[("after_id", &after)]); }
            let response = request.send().await.map_err(|_| "模型目录连接失败")?;
            let data: Value = serde_json::from_str(&text(response).await?).map_err(|_| "模型目录 JSON 无效")?;
            let (models, next) = messages_model_page(&data)?;
            all.extend(models);
            match next {
                None => return Ok(all),
                Some(id) if id != after => after = id.to_owned(),
                _ => return Err("模型目录分页没有推进".into()),
            }
        }
        return Err("模型目录超过读取上限，可手动添加模型 ID".into());
    }
    let response = protocol.authenticate(http.get(url), &key)
        .send()
        .await
        .map_err(|_| "模型目录连接失败")?;
    if response.status().is_success() {
        let data: Value =
            serde_json::from_str(&text(response).await?).map_err(|_| "模型目录 JSON 无效")?;
        return data["data"]
            .as_array()
            .cloned()
            .ok_or("模型目录格式无效".into());
    }
    if provider != "qwen" || ![404, 405].contains(&response.status().as_u16()) {
        return Err(format!("模型目录 HTTP {}", response.status().as_u16()));
    }
    if base.contains("qianwenaiapi.com") {
        return docs(provider, false).await;
    }
    let url = format!(
        "{}/api/v1/models",
        base.trim_end_matches("/compatible-mode/v1")
    );
    let mut all = Vec::new();
    for page in 1..=6 {
        let response = http
            .get(&url)
            .bearer_auth(&key)
            .query(&[
                ("page_no", page.to_string()),
                ("page_size", "100".into()),
                ("capabilities", "TG".into()),
            ])
            .send()
            .await
            .map_err(|_| "千问模型目录连接失败")?;
        let data: Value =
            serde_json::from_str(&text(response).await?).map_err(|_| "千问模型目录 JSON 无效")?;
        let (rows, total) = qwen_page(&data)?;
        if rows.is_empty() && all.len() < total {
            return Err("千问模型目录分页不完整".into());
        }
        all.extend(rows);
        if all.len() >= total {
            return Ok(all);
        }
    }
    Err("千问模型目录超过读取上限，保留已有目录".into())
}

fn messages_model_page(data: &Value) -> Result<(Vec<Value>, Option<&str>), String> {
    let models = data["data"].as_array().ok_or("模型目录格式无效")?;
    let next = if data["has_more"] == true {
        Some(data["last_id"].as_str().filter(|id| !id.is_empty()).ok_or("模型目录缺少分页标识")?)
    } else { None };
    let normal = models.iter().cloned().map(|mut model| {
        if let Some(name) = model["display_name"].as_str().filter(|name| !name.is_empty()) {
            model["name"] = json!(name);
        }
        model
    }).collect();
    Ok((normal, next))
}
pub async fn models(app: &tauri::AppHandle, provider: &str) -> Result<Vec<Value>, String> {
    tokio::time::timeout(Duration::from_secs(30), fetch_models(app, provider))
        .await
        .map_err(|_| "模型目录读取超时")?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn messages_catalog_preserves_display_names_and_requires_pagination_cursor() {
        let page = json!({"data":[{"id":"sample-model","display_name":"Sample"}],"has_more":true,"last_id":"sample-model"});
        let (items, after) = messages_model_page(&page).unwrap();
        assert_eq!(items[0]["name"], "Sample");
        assert_eq!(after, Some("sample-model"));
        assert!(messages_model_page(&json!({"data":[],"has_more":true})).is_err());
    }
    #[test]
    fn documentation_discovery_and_paged_metadata_are_bounded_and_normalized() {
        let rows = documented_models(
            "glm",
            "# GLM-5.3-Flash\nGLM-5.3 GLM-5.3-Flash GLM-Image GLM-TTS GLM-5.4-Flash",
        )
        .unwrap();
        assert_eq!(rows.len(), 3);
        assert!(rows.iter().any(|v| v["id"] == "glm-5.4-flash"));
        assert!(documented_models("glm", "changed content").is_err());
        let (rows,total)=qwen_page(&json!({"output":{"total":2,"models":[{"model":"qwen-next","name":"Next","model_info":{"context_window":123456},"inference_metadata":{"request_modality":["Text","Image"],"response_modality":["Text"]}}]}})).unwrap();
        assert_eq!(total, 2);
        assert_eq!(rows[0]["input_modalities"], json!(["text", "image"]));
        assert_eq!(rows[0]["context_length"], 123456);
        assert_eq!(reasoning("qwen", "qwen3.8-flash"), Some("qwen38"));
        assert_eq!(reasoning("glm", "new-custom"), None);
    }
}
