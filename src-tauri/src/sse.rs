/// Decode complete UTF-8 lines and SSE events, never individual network chunks.
#[derive(Default)]
pub struct Decoder {
    buffer: Vec<u8>,
    data: Option<String>,
    size: usize,
}
impl Decoder {
    pub fn push(&mut self, bytes: &[u8]) -> Result<Vec<String>, String> {
        self.size = self.size.saturating_add(bytes.len());
        if self.size > 32 * 1024 * 1024 {
            return Err("流式响应超出大小上限".into());
        }
        let mut events = Vec::new();
        for part in bytes.split_inclusive(|byte| *byte == b'\n') {
            let line = part.strip_suffix(b"\n");
            let fragment = line.unwrap_or(part);
            if self.buffer.len() + fragment.len() > 1024 * 1024 {
                return Err("流式事件过大".into());
            }
            if self.buffer.is_empty() && line.is_some() {
                self.line(fragment, &mut events)?;
            } else {
                self.buffer.extend_from_slice(fragment);
                if line.is_some() {
                    let complete = std::mem::take(&mut self.buffer);
                    self.line(&complete, &mut events)?;
                }
            }
        }
        Ok(events)
    }
    fn line(&mut self, bytes: &[u8], events: &mut Vec<String>) -> Result<(), String> {
        let line = std::str::from_utf8(bytes)
            .map_err(|_| "流式响应包含无效 UTF-8")?
            .trim_end_matches('\r');
        if line.is_empty() {
            if let Some(data) = self.data.take() {
                events.push(data);
            }
        } else if let Some(value) = line.strip_prefix("data:") {
            let value = value.strip_prefix(' ').unwrap_or(value);
            let separator = self.data.is_some();
            let data = self.data.get_or_insert_with(String::new);
            if data.len() + usize::from(separator) + value.len() > 1024 * 1024 {
                return Err("流式事件过大".into());
            }
            if separator {
                data.push('\n');
            }
            data.push_str(value);
        }
        Ok(())
    }
    pub fn finish(&mut self) -> Result<Vec<String>, String> {
        let mut events = Vec::new();
        let tail = std::mem::take(&mut self.buffer);
        if !tail.is_empty() {
            self.line(&tail, &mut events)?;
        }
        self.line(b"", &mut events)?;
        Ok(events)
    }
}

#[derive(Default)]
pub struct Completion {
    pub content: String,
    pub reasoning: String,
    pub finish_reason: Option<String>,
    pub tools: std::collections::BTreeMap<i64, serde_json::Value>,
    pub usage: (i64, i64),
    pub usage_received: bool,
    pub done: bool,
    pub keep_gemini_signature: bool,
    pub keep_deepseek_extension: bool,
    pub server_tool_calls: serde_json::Value,
    pub annotations: serde_json::Value,
    pub title: Option<String>,
}
impl Completion {
    pub fn accept(&mut self, event: &str) -> Result<Option<String>, String> {
        if self.done {
            return Ok(None);
        }
        if event.trim() == "[DONE]" {
            crate::custom_protocol::finish_tools(self)?;
            return Ok(None);
        }
        let json: serde_json::Value =
            serde_json::from_str(event).map_err(|_| "流式响应 JSON 解析失败")?;
        if json.get("error").is_some() {
            return Err("服务端返回流式错误".into());
        }
        if let Some(usage) = parse_usage(&json["usage"]) {
            self.usage = usage;
            self.usage_received = true;
        }
        let delta = &json["choices"][0]["delta"];
        if self.keep_deepseek_extension {
            if json["choices"][0]["server_tool_event"]["type"] == "step_reasoning_done" {
                self.reasoning.clear();
            }
            if let Some(calls) = delta.get("server_tool_calls").filter(|value| value.is_array()) {
                self.server_tool_calls = calls.clone();
            }
            if let Some(annotations) = delta.get("annotations").filter(|value| value.is_array()) {
                self.annotations = annotations.clone();
            }
            for results in [&json["web_search"], &delta["web_search"], &json["search_info"]["search_results"],
                            &json["output"]["search_info"]["search_results"], &delta["search_info"]["search_results"]] {
                let Some(items) = results.as_array() else { continue };
                if self.annotations.is_null() { self.annotations = serde_json::json!([]); }
                if let Some(out) = self.annotations.as_array_mut() {
                    for item in items.iter().take(12) {
                        let Some(url) = item["url"].as_str().or_else(||item["link"].as_str()) else { continue };
                        if out.len() >= 12 || url.len() > 2048 || !url.starts_with("https://")
                            || out.iter().any(|v| v["url_citation"]["url"] == url) { continue; }
                        let title: String = item["title"].as_str().unwrap_or(url).chars().take(180).collect();
                        out.push(serde_json::json!({"type":"url_citation","url_citation":{"url":url,"title":title}}));
                    }
                }
            }
            if let Some(title) = delta["title"].as_str().filter(|title| !title.trim().is_empty()) {
                self.title = Some(title.chars().take(80).collect());
            }
        }
        if let Some(reason) = json["choices"][0]["finish_reason"].as_str() {
            self.finish_reason = Some(reason.into());
        }
        if let Some(reasoning) = delta["reasoning_content"].as_str() {
            self.reasoning.push_str(reasoning);
            if self.reasoning.len() > 8 * 1024 * 1024 {
                return Err("思考响应超出安全长度".into());
            }
        }
        if let Some(calls) = delta["tool_calls"].as_array() {
            for call in calls {
                let index = call["index"]
                    .as_i64()
                    .filter(|index| (0..128).contains(index))
                    .ok_or("工具调用缺少有效索引")?;
                let entry = self.tools.entry(index).or_insert_with(|| serde_json::json!({ "id": "", "type": "function", "function": { "name": "", "arguments": "" } }));
                if let Some(id) = call["id"].as_str() {
                    entry["id"] = id.into();
                }
                if let Some(signature) = call
                    .pointer("/extra_content/google/thought_signature")
                    .and_then(serde_json::Value::as_str)
                    .filter(|_| self.keep_gemini_signature)
                {
                    entry["extra_content"] =
                        serde_json::json!({"google":{"thought_signature":signature}});
                }
                for field in ["name", "arguments"] {
                    if let Some(part) = call["function"][field].as_str() {
                        if let serde_json::Value::String(value) = &mut entry["function"][field] {
                            if value.len() + part.len() > 1024 * 1024 {
                                return Err("工具调用超出大小上限".into());
                            }
                            value.push_str(part);
                        }
                    }
                }
            }
        }
        let content = delta["content"].as_str().filter(|text| !text.is_empty());
        if let Some(text) = content {
            if self.content.len() + text.len() > 8 * 1024 * 1024 {
                return Err("接口流式响应过大".into());
            }
            self.content.push_str(text);
        }
        Ok(content.map(str::to_string))
    }
}

pub fn parse_usage(value: &serde_json::Value) -> Option<(i64, i64)> {
    Some((
        value["prompt_tokens"].as_i64().filter(|v| *v >= 0)?,
        value["completion_tokens"].as_i64().filter(|v| *v >= 0)?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_signed_deepseek_steps_and_only_the_final_reasoning_for_replay() {
        let mut completion = Completion { keep_deepseek_extension: true, ..Default::default() };
        completion.accept(r#"{"choices":[{"delta":{"reasoning_content":"search plan"}}]}"#).unwrap();
        completion.accept(r#"{"choices":[{"server_tool_event":{"type":"step_reasoning_done"},"delta":{}}]}"#).unwrap();
        completion.accept(r#"{"choices":[{"delta":{"reasoning_content":"final reasoning","content":"answer"}}]}"#).unwrap();
        completion.accept(r#"{"choices":[{"delta":{"title":"Example","server_tool_calls":[{"calls":[{"signature":"fixture"}]}],"annotations":[{"type":"url_citation"}]},"finish_reason":"stop"}]}"#).unwrap();
        assert_eq!(completion.reasoning, "final reasoning");
        assert_eq!(completion.server_tool_calls[0]["calls"][0]["signature"], "fixture");
        assert_eq!(completion.annotations[0]["type"], "url_citation");
        assert_eq!(completion.title.as_deref(), Some("Example"));
    }
    #[test]
    fn thinking_context_and_usage_survive_null_usage_chunks() {
        let mut completion = Completion::default();
        completion
            .accept(r#"{"choices":[{"delta":{"reasoning_content":"first"}}]}"#)
            .unwrap();
        completion.accept(r#"{"choices":[{"delta":{"reasoning_content":" second","content":"answer"},"finish_reason":"length"}],"usage":{"prompt_tokens":7,"completion_tokens":11}}"#).unwrap();
        completion.accept(r#"{"choices":[],"usage":null}"#).unwrap();
        completion.accept("[DONE]").unwrap();
        assert_eq!(completion.reasoning, "first second");
        assert_eq!(completion.content, "answer");
        assert_eq!(completion.usage, (7, 11));
        assert!(completion.usage_received);
        assert_eq!(completion.finish_reason.as_deref(), Some("length"));
        assert_eq!(
            parse_usage(&serde_json::json!({"prompt_tokens":-1,"completion_tokens":9})),
            None
        );
        assert_eq!(parse_usage(&serde_json::json!({"prompt_tokens":1})), None);
    }
    #[test]
    fn decodes_chinese_split_at_every_byte_and_crlf_multiline_events() {
        let stream = ": ping\r\ndata: {\r\ndata: \"text\":\"鲸鱼\"}\r\n\r\ndata: [DONE]";
        let mut decoder = Decoder::default();
        let mut events = Vec::new();
        for byte in stream.as_bytes() {
            events.extend(decoder.push(&[*byte]).unwrap());
        }
        events.extend(decoder.finish().unwrap());
        assert_eq!(events, vec!["{\n\"text\":\"鲸鱼\"}", "[DONE]"]);
    }
    #[test]
    fn rejects_invalid_utf8_json_and_provider_error() {
        assert!(Decoder::default().push(b"data: \xff\n\n").is_err());
        assert!(Completion::default().accept("invalid json").is_err());
        assert!(Completion::default()
            .accept(r#"{"error":{"message":"failed"}}"#)
            .is_err());
    }
    #[test]
    fn completion_validates_tool_batches_and_discards_truncated_calls() {
        let call = |index: usize, args: &str| serde_json::json!({"index":index, "id":"a",
            "function":{"name":"query_todo", "arguments":args}});
        for calls in [vec![call(0, "[]")], vec![call(0, "{}"), call(1, "{}")]] {
            let mut reply = Completion::default();
            reply.accept(&serde_json::json!({"choices":[{"delta":{"tool_calls":calls}}]}).to_string()).unwrap();
            assert!(reply.accept("[DONE]").is_err());
            assert!(!reply.done);
        }
        let mut reply = Completion::default();
        reply.accept(&serde_json::json!({"choices":[{"finish_reason":"length","delta":{"tool_calls":[call(0, "{")]}}]}).to_string()).unwrap();
        reply.accept("[DONE]").unwrap();
        assert!(reply.tools.is_empty());
    }

    #[test]
    fn assembles_tool_fragments_and_requires_done_marker() {
        let mut completion = Completion {
            keep_gemini_signature: true,
            ..Default::default()
        };
        for part in [
            r#"{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"create_","arguments":"{"},"extra_content":{"google":{"thought_signature":"fixture"}}}]}}]}"#,
            r#"{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"todo","arguments":"}"}}]}}]}"#,
        ] {
            completion.accept(part).unwrap();
        }
        assert_eq!(completion.tools[&0]["function"]["name"], "create_todo");
        assert_eq!(completion.tools[&0]["function"]["arguments"], "{}");
        assert_eq!(
            completion.tools[&0]["extra_content"]["google"]["thought_signature"],
            "fixture"
        );
        assert!(!completion.done);
        completion.accept("[DONE]").unwrap();
        assert!(completion.done);
    }
}
