/// Decode complete UTF-8 lines and SSE events, never individual network chunks.
#[derive(Default)]
pub struct Decoder {
    buffer: Vec<u8>,
    data: Vec<String>,
    size: usize,
}
impl Decoder {
    pub fn push(&mut self, bytes: &[u8]) -> Result<Vec<String>, String> {
        self.buffer.extend_from_slice(bytes);
        let mut events = Vec::new();
        while let Some(end) = self.buffer.iter().position(|byte| *byte == b'\n') {
            let line = self.buffer.drain(..=end).collect::<Vec<_>>();
            self.line(&line[..line.len() - 1], &mut events)?;
        }
        if self.buffer.len() + self.size > 1024 * 1024 {
            return Err("流式事件过大".into());
        }
        Ok(events)
    }
    fn line(&mut self, bytes: &[u8], events: &mut Vec<String>) -> Result<(), String> {
        let line = std::str::from_utf8(bytes)
            .map_err(|_| "流式响应包含无效 UTF-8")?
            .trim_end_matches('\r');
        if line.is_empty() {
            if !self.data.is_empty() {
                events.push(self.data.join("\n"));
                self.data.clear();
                self.size = 0;
            }
        } else if let Some(value) = line.strip_prefix("data:") {
            let value = value.strip_prefix(' ').unwrap_or(value);
            self.size += value.len();
            if self.size > 1024 * 1024 {
                return Err("流式事件过大".into());
            }
            self.data.push(value.to_string());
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
}
impl Completion {
    pub fn accept(&mut self, event: &str) -> Result<Option<String>, String> {
        if self.done {
            return Ok(None);
        }
        if event.trim() == "[DONE]" {
            self.done = true;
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
                    .filter(|index| *index >= 0)
                    .ok_or("工具调用缺少有效索引")?;
                let entry = self.tools.entry(index).or_insert_with(|| serde_json::json!({ "id": "", "type": "function", "function": { "name": "", "arguments": "" } }));
                if let Some(id) = call["id"].as_str() {
                    entry["id"] = id.into();
                }
                for field in ["name", "arguments"] {
                    if let Some(part) = call["function"][field].as_str() {
                        let old = entry["function"][field].as_str().unwrap_or("");
                        entry["function"][field] = format!("{old}{part}").into();
                    }
                }
            }
        }
        let content = delta["content"].as_str().filter(|text| !text.is_empty());
        if let Some(text) = content {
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
    fn assembles_tool_fragments_and_requires_done_marker() {
        let mut completion = Completion::default();
        for part in [
            r#"{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"create_","arguments":"{"}}]}}]}"#,
            r#"{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"todo","arguments":"}"}}]}}]}"#,
        ] {
            completion.accept(part).unwrap();
        }
        assert_eq!(completion.tools[&0]["function"]["name"], "create_todo");
        assert_eq!(completion.tools[&0]["function"]["arguments"], "{}");
        assert!(!completion.done);
        completion.accept("[DONE]").unwrap();
        assert!(completion.done);
    }
}
