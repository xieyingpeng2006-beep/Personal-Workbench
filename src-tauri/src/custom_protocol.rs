use crate::sse::{self, Completion};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Protocol {
    #[default]
    ChatCompletions,
    Responses,
    Messages,
}

impl Protocol {
    pub fn is_default(&self) -> bool {
        *self == Self::ChatCompletions
    }

    pub fn path(self) -> &'static str {
        match self {
            Self::ChatCompletions => "chat/completions",
            Self::Responses => "responses",
            Self::Messages => "messages",
        }
    }

    pub fn authenticate(
        self,
        request: reqwest::RequestBuilder,
        key: &str,
    ) -> reqwest::RequestBuilder {
        match self {
            Self::Messages => request
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01"),
            _ => request.bearer_auth(key),
        }
    }

    pub fn route(self, base: &str, model: &str) -> String {
        format!(
            "{:x}",
            Sha256::digest(format!("{}\n{base}\n{model}", self.path()))
        )
    }

    pub fn body(self, mut body: Value, route: &str) -> Result<Value, String> {
        let messages = body["messages"].as_array_mut().ok_or("会话消息格式无效")?;
        if self.is_default() {
            for message in messages.iter_mut().filter_map(Value::as_object_mut) {
                message.remove("protocol_context");
            }
            return Ok(body);
        }
        let messages = std::mem::take(messages);
        let stream = body["stream"].as_bool().unwrap_or(false);
        let max_tokens = body["max_tokens"].as_u64();
        let mut result = match self {
            Self::Responses => json!({
                "model":body["model"], "input":responses_input(&messages, route)?,
                "stream":stream, "store":false
            }),
            Self::Messages => {
                let (system, history) = messages_input(&messages, route)?;
                let mut result = json!({
                    "model":body["model"], "messages":history, "stream":stream,
                    "max_tokens":max_tokens.unwrap_or(4096)
                });
                if !system.is_empty() {
                    result["system"] = json!(system);
                }
                result
            }
            Self::ChatCompletions => unreachable!(),
        };
        if self == Self::Responses {
            if stream {
                result["include"] = json!(["reasoning.encrypted_content"]);
            }
            if let Some(limit) = max_tokens {
                result["max_output_tokens"] = json!(limit.max(16));
            }
        }
        if let Some(tools) = body["tools"].as_array().filter(|tools| !tools.is_empty()) {
            let mut mapped = Vec::with_capacity(tools.len());
            for tool in tools {
                let function = &tool["function"];
                let name = required(function, "name")?;
                let description = function["description"].as_str().unwrap_or_default();
                let schema = function["parameters"]
                    .as_object()
                    .ok_or("工具缺少参数定义")?;
                mapped.push(match self {
                    Self::Responses => json!({"type":"function","name":name,"description":description,"parameters":schema,"strict":false}),
                    Self::Messages => json!({"name":name,"description":description,"input_schema":schema}),
                    Self::ChatCompletions => unreachable!(),
                });
            }
            result["tools"] = json!(mapped);
        }
        Ok(result)
    }

    pub fn parse_reply(self, data: &Value) -> Result<Completion, String> {
        let mut completion = Completion::default();
        match self {
            Self::ChatCompletions => {
                let message = &data["choices"][0]["message"];
                if !message.is_object() {
                    return Err("连接响应缺少有效消息".into());
                }
                completion.content = message["content"].as_str().unwrap_or_default().to_owned();
                completion.reasoning = message["reasoning_content"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned();
                set_usage(&mut completion, sse::parse_usage(&data["usage"]));
            }
            Self::Responses => {
                if !matches!(
                    data["status"].as_str(),
                    Some("completed" | "incomplete") | None
                ) || !data["output"].is_array()
                    || data["error"].is_object()
                {
                    return Err("Responses 接口缺少有效输出".into());
                }
                let mut stream = NativeStream::default();
                stream.finish_responses(data, &mut completion)?;
            }
            Self::Messages => {
                let blocks = data["content"]
                    .as_array()
                    .ok_or("Messages 接口缺少有效消息")?;
                let mut usage = [None; 2];
                read_message_usage(&data["usage"], &mut usage);
                set_usage(&mut completion, usage[0].zip(usage[1]));
                for block in blocks {
                    match block["type"].as_str() {
                        Some("text") => completion.content.push_str(required(block, "text")?),
                        Some("thinking") => {
                            completion.reasoning.push_str(required(block, "thinking")?)
                        }
                        _ => {}
                    }
                }
            }
        }
        Ok(completion)
    }
}

fn required<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value[key]
        .as_str()
        .ok_or_else(|| format!("接口数据缺少 {key}"))
}

fn retained<'a>(message: &'a Value, route: &str) -> impl Iterator<Item = &'a Value> {
    let context = &message["protocol_context"];
    context["route"]
        .as_str()
        .filter(|id| *id == route)
        .and_then(|_| context["items"].as_array())
        .into_iter()
        .flatten()
}

fn content_blocks(value: &Value, protocol: Protocol) -> Result<Vec<Value>, String> {
    if let Some(text) = value.as_str() {
        return Ok((!text.is_empty())
            .then(|| text_block(text, protocol))
            .into_iter()
            .collect());
    }
    if value.is_null() {
        return Ok(vec![]);
    }
    let mut output = Vec::new();
    for part in value.as_array().ok_or("消息内容格式无效")? {
        match part["type"].as_str() {
            Some("text") => {
                let text = required(part, "text")?;
                if !text.is_empty() {
                    output.push(text_block(text, protocol));
                }
            }
            Some("image_url") => {
                let url = required(&part["image_url"], "url")?;
                let (header, data) = url.split_once(',').ok_or("当前协议需要内嵌图片")?;
                let mime = header
                    .strip_prefix("data:")
                    .and_then(|header| header.strip_suffix(";base64"))
                    .filter(|mime| {
                        matches!(
                            *mime,
                            "image/jpeg" | "image/png" | "image/gif" | "image/webp"
                        )
                    })
                    .ok_or("第三方协议支持 JPEG、PNG、GIF 和 WebP 图片")?;
                output.push(match protocol {
                    Protocol::Messages => json!({"type":"image","source":{"type":"base64","media_type":mime,"data":data}}),
                    Protocol::Responses => json!({"type":"input_image","image_url":url,"detail":"auto"}),
                    Protocol::ChatCompletions => unreachable!(),
                });
            }
            _ => return Err("第三方协议不支持该消息内容类型".into()),
        }
    }
    Ok(output)
}

fn text_block(text: &str, protocol: Protocol) -> Value {
    json!({"type": if protocol == Protocol::Messages { "text" } else { "input_text" }, "text":text})
}

fn responses_input(messages: &[Value], route: &str) -> Result<Vec<Value>, String> {
    let mut input = Vec::new();
    for message in messages {
        let role = required(message, "role")?;
        if role == "tool" {
            input.push(json!({"type":"function_call_output","call_id":required(message,"tool_call_id")?,"output":required(message,"content")?}));
            continue;
        }
        if !matches!(role, "system" | "developer" | "user" | "assistant") {
            return Err("Responses 接口不支持此消息角色".into());
        }
        if role == "assistant" {
            input.extend(
                retained(message, route)
                    .filter(|item| item["type"] == "reasoning")
                    .cloned(),
            );
        }
        let blocks = content_blocks(&message["content"], Protocol::Responses)?;
        if !blocks.is_empty() {
            let content = if let Some(text) = message["content"].as_str() {
                json!(text)
            } else {
                json!(blocks)
            };
            input.push(json!({"role":role,"content":content}));
        }
        if let Some(calls) = message["tool_calls"].as_array() {
            for call in calls {
                let f = &call["function"];
                input.push(json!({"type":"function_call","call_id":required(call,"id")?,"name":required(f,"name")?,"arguments":required(f,"arguments")?}));
            }
        }
    }
    Ok(input)
}

fn messages_input(messages: &[Value], route: &str) -> Result<(Vec<Value>, Vec<Value>), String> {
    let mut system = Vec::new();
    let mut turns: Vec<(String, Vec<Value>)> = Vec::new();
    for message in messages {
        let role = required(message, "role")?;
        let blocks = content_blocks(&message["content"], Protocol::Messages)?;
        let (role, blocks) = match role {
            "system" | "developer" => {
                system.extend(blocks);
                continue;
            }
            "tool" => (
                "user",
                vec![
                    json!({"type":"tool_result","tool_use_id":required(message,"tool_call_id")?,"content":required(message,"content")?}),
                ],
            ),
            "user" => ("user", blocks),
            "assistant" => {
                let mut content: Vec<_> = retained(message, route)
                    .filter(|item| {
                        matches!(
                            item["type"].as_str(),
                            Some("thinking" | "redacted_thinking")
                        )
                    })
                    .cloned()
                    .collect();
                content.extend(blocks);
                if let Some(calls) = message["tool_calls"].as_array() {
                    for call in calls {
                        let f = &call["function"];
                        let input = parse_tool_input(required(f, "arguments")?)?;
                        content.push(json!({"type":"tool_use","id":required(call,"id")?,"name":required(f,"name")?,"input":input}));
                    }
                }
                ("assistant", content)
            }
            _ => return Err("Messages 接口不支持此消息角色".into()),
        };
        if !blocks.is_empty() {
            if let Some((_, previous)) = turns.last_mut().filter(|(last, _)| last == role) {
                previous.extend(blocks);
            } else {
                turns.push((role.into(), blocks));
            }
        }
    }
    Ok((
        system,
        turns
            .into_iter()
            .map(|(role, content)| json!({"role":role,"content":content}))
            .collect(),
    ))
}

fn parse_tool_input(arguments: &str) -> Result<serde_json::Map<String, Value>, String> {
    serde_json::from_str(if arguments.is_empty() {
        "{}"
    } else {
        arguments
    })
    .map_err(|_| "接口工具参数不是有效的 JSON 对象".into())
}

fn tool(id: &str, name: &str, arguments: &str) -> Value {
    json!({"id":id,"type":"function","function":{"name":name,"arguments":arguments}})
}

fn set_usage(completion: &mut Completion, usage: Option<(i64, i64)>) {
    if let Some(usage) = usage {
        completion.usage = usage;
        completion.usage_received = true;
    }
}

fn count(value: &Value, key: &str) -> Option<i64> {
    value[key].as_i64().filter(|number| *number >= 0)
}

fn read_message_usage(value: &Value, usage: &mut [Option<i64>; 2]) {
    if let Some(input) = count(value, "input_tokens") {
        usage[0] = input
            .checked_add(count(value, "cache_creation_input_tokens").unwrap_or(0))
            .and_then(|input| {
                input.checked_add(count(value, "cache_read_input_tokens").unwrap_or(0))
            });
    }
    if let Some(output) = count(value, "output_tokens") {
        usage[1] = Some(output);
    }
}

fn delta(target: &mut String, text: &str) -> Result<(), String> {
    if target.len() + text.len() > 8 * 1024 * 1024 {
        return Err("接口流式响应过大".into());
    }
    target.push_str(text);
    Ok(())
}

#[derive(Default)]
pub struct NativeStream {
    usage: [Option<i64>; 2],
    context: BTreeMap<i64, Value>,
}

impl NativeStream {
    pub fn context(&self, route: &str) -> Option<Value> {
        if self.context.is_empty() {
            return None;
        }
        let context = json!({"route":route,"items":self.context.values().collect::<Vec<_>>()});
        (context.to_string().len() <= 256 * 1024).then_some(context)
    }

    pub fn accept(
        &mut self,
        protocol: Protocol,
        event: &str,
        completion: &mut Completion,
    ) -> Result<Option<String>, String> {
        if protocol.is_default() {
            return completion.accept(event);
        }
        // Native protocols require their own terminal event before tools may run.
        if event.trim() == "[DONE]" {
            return Ok(None);
        }
        let data: Value = serde_json::from_str(event).map_err(|_| "第三方接口流式 JSON 无效")?;
        let event_type = required(&data, "type")?;
        if matches!(event_type, "error" | "response.failed") {
            return Err("第三方接口返回流式错误".into());
        }
        let text = match protocol {
            Protocol::Messages => self.accept_messages(event_type, &data, completion)?,
            Protocol::Responses => self.accept_responses(event_type, &data, completion)?,
            Protocol::ChatCompletions => unreachable!(),
        };
        if let Some(text) = &text {
            delta(&mut completion.content, text)?;
        }
        Ok(text)
    }

    fn accept_messages(
        &mut self,
        event: &str,
        data: &Value,
        out: &mut Completion,
    ) -> Result<Option<String>, String> {
        let block_index = || {
            data["index"]
                .as_i64()
                .filter(|index| (0..1024).contains(index))
                .ok_or("Messages 内容块索引无效")
        };
        match event {
            "message_start" => read_message_usage(&data["message"]["usage"], &mut self.usage),
            "message_delta" => {
                read_message_usage(&data["usage"], &mut self.usage);
                out.finish_reason = data["delta"]["stop_reason"].as_str().map(|reason| {
                    match reason {
                        "max_tokens" => "length",
                        "refusal" => "content_filter",
                        "tool_use" => "tool_calls",
                        _ => "stop",
                    }
                    .into()
                });
            }
            "content_block_start" => {
                let block = &data["content_block"];
                match block["type"].as_str() {
                    Some("text") => {
                        return Ok(block["text"]
                            .as_str()
                            .filter(|text| !text.is_empty())
                            .map(str::to_owned))
                    }
                    Some("tool_use") => {
                        let input = block["input"].as_object().ok_or("Messages 工具输入无效")?;
                        let arguments = if input.is_empty() {
                            String::new()
                        } else {
                            block["input"].to_string()
                        };
                        out.tools.insert(
                            block_index()?,
                            tool(required(block, "id")?, required(block, "name")?, &arguments),
                        );
                    }
                    Some("thinking" | "redacted_thinking") => {
                        self.context.insert(block_index()?, block.clone());
                    }
                    _ => {}
                }
            }
            "content_block_delta" => {
                let part = &data["delta"];
                match part["type"].as_str() {
                    Some("text_delta") => return Ok(Some(required(part, "text")?.into())),
                    Some("input_json_delta") => {
                        let call = out
                            .tools
                            .get_mut(&block_index()?)
                            .ok_or("工具参数缺少起始事件")?;
                        let mut arguments = std::mem::take(&mut call["function"]["arguments"])
                            .as_str()
                            .unwrap_or_default()
                            .to_owned();
                        if arguments.len() + required(part, "partial_json")?.len() > 1024 * 1024 {
                            return Err("工具参数过大".into());
                        }
                        arguments.push_str(required(part, "partial_json")?);
                        call["function"]["arguments"] = json!(arguments);
                    }
                    Some("thinking_delta" | "signature_delta") => {
                        let block = self
                            .context
                            .get_mut(&block_index()?)
                            .ok_or("思考增量缺少起始事件")?;
                        let field = if part["type"] == "thinking_delta" {
                            "thinking"
                        } else {
                            "signature"
                        };
                        let input = required(part, field)?;
                        let mut value = std::mem::take(&mut block[field])
                            .as_str()
                            .unwrap_or_default()
                            .to_owned();
                        delta(&mut value, input)?;
                        block[field] = json!(value);
                        if field == "thinking" {
                            delta(&mut out.reasoning, input)?;
                        }
                    }
                    _ => {}
                }
            }
            "message_stop" => {
                set_usage(out, self.usage[0].zip(self.usage[1]));
                self.context.retain(|_, item| {
                    item["type"] == "redacted_thinking"
                        || item["signature"].as_str().is_some_and(|s| !s.is_empty())
                });
                finish_tools(out)?;
            }
            _ => {}
        }
        Ok(None)
    }

    fn accept_responses(
        &mut self,
        event: &str,
        data: &Value,
        out: &mut Completion,
    ) -> Result<Option<String>, String> {
        match event {
            "response.output_text.delta" => return Ok(Some(required(data, "delta")?.into())),
            "response.reasoning_summary_text.delta" => {
                delta(&mut out.reasoning, required(data, "delta")?)?
            }
            "response.refusal.delta" | "response.refusal.done" => {
                out.finish_reason = Some("content_filter".into())
            }
            "response.output_item.done" => {
                let index = data["output_index"]
                    .as_i64()
                    .filter(|i| (0..1024).contains(i))
                    .ok_or("Responses 输出索引无效")?;
                self.response_item(index, &data["item"], out)?;
            }
            "response.completed" | "response.incomplete" => {
                if event == "response.incomplete" {
                    out.finish_reason = Some(
                        if data["response"]["incomplete_details"]["reason"] == "content_filter" {
                            "content_filter"
                        } else {
                            "length"
                        }
                        .into(),
                    );
                }
                self.finish_responses(&data["response"], out)?;
            }
            _ => {}
        }
        Ok(None)
    }

    fn response_item(
        &mut self,
        index: i64,
        item: &Value,
        out: &mut Completion,
    ) -> Result<(), String> {
        match item["type"].as_str() {
            Some("function_call") => {
                out.tools.insert(
                    index,
                    tool(
                        required(item, "call_id")?,
                        required(item, "name")?,
                        required(item, "arguments")?,
                    ),
                );
            }
            Some("reasoning") if item["encrypted_content"].is_string() => {
                self.context.insert(index, item.clone());
            }
            Some("message")
                if item["content"].as_array().is_some_and(|blocks| {
                    blocks.iter().any(|block| block["type"] == "refusal")
                }) =>
            {
                out.finish_reason = Some("content_filter".into());
            }
            _ => {}
        }
        Ok(())
    }

    fn finish_responses(&mut self, response: &Value, out: &mut Completion) -> Result<(), String> {
        if !response.is_object() || response["status"] == "failed" || response["error"].is_object()
        {
            return Err("Responses 接口缺少有效结束信息".into());
        }
        if response["status"] == "incomplete" && out.finish_reason.is_none() {
            out.finish_reason = Some(
                if response["incomplete_details"]["reason"] == "content_filter" {
                    "content_filter"
                } else {
                    "length"
                }
                .into(),
            );
        }
        let needs_text = out.content.is_empty();
        if let Some(items) = response["output"].as_array() {
            out.tools.clear();
            self.context.clear();
            for (index, item) in items.iter().enumerate() {
                self.response_item(index as i64, item, out)?;
                if needs_text && item["type"] == "message" {
                    for block in item["content"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter(|block| block["type"] == "output_text")
                    {
                        delta(&mut out.content, required(block, "text")?)?;
                    }
                }
            }
        }
        let usage = &response["usage"];
        set_usage(
            out,
            count(usage, "input_tokens").zip(count(usage, "output_tokens")),
        );
        finish_tools(out)
    }
}

pub(crate) fn finish_tools(out: &mut Completion) -> Result<(), String> {
    if matches!(
        out.finish_reason.as_deref(),
        Some("length" | "content_filter")
    ) {
        out.tools.clear();
    } else {
        let mut ids = std::collections::BTreeSet::new();
        for call in out.tools.values_mut() {
            let id = required(call, "id")?;
            if id.is_empty()
                || required(&call["function"], "name")?.is_empty()
                || !ids.insert(id.to_owned())
            {
                return Err("第三方接口返回无效或重复的工具调用".into());
            }
            let args = required(&call["function"], "arguments")?;
            parse_tool_input(args)?;
            if args.is_empty() {
                call["function"]["arguments"] = json!("{}");
            }
        }
        if !out.tools.is_empty() {
            out.finish_reason = Some("tool_calls".into());
        }
    }
    out.done = true;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_text_images_and_tool_round_trips_to_each_protocol() {
        let history = json!({"model":"test","stream":true,"max_tokens":64,"messages":[
            {"role":"system","content":"system"},
            {"role":"user","content":[{"type":"text","text":"check the image"},{"type":"image_url","image_url":{"url":"data:image/png;base64,ZmFrZQ=="}}]},
            {"role":"assistant","content":null,"tool_calls":[{"id":"a","function":{"name":"lookup","arguments":"{\"number\":1}"}},{"id":"b","function":{"name":"lookup","arguments":"{}"}}]},
            {"role":"tool","tool_call_id":"a","content":"one"},
            {"role":"tool","tool_call_id":"b","content":"two"}
        ],"tools":[{"type":"function","function":{"name":"lookup","parameters":{"type":"object","properties":{}}}}]});
        let responses = Protocol::Responses.body(history.clone(), "test").unwrap();
        assert_eq!(responses["input"][1]["content"][1]["type"], "input_image");
        assert_eq!(responses["input"][2]["call_id"], "a");
        assert_eq!(responses["input"][5]["type"], "function_call_output");
        assert_eq!(responses["input"][5]["call_id"], "b");
        assert_eq!(responses["max_output_tokens"], 64);
        assert_eq!(responses["store"], false);
        assert_eq!(responses["tools"][0]["name"], "lookup");
        let messages = Protocol::Messages.body(history, "test").unwrap();
        assert_eq!(messages["system"][0]["text"], "system");
        assert_eq!(
            messages["messages"][0]["content"][1]["source"]["data"],
            "ZmFrZQ=="
        );
        assert_eq!(messages["messages"][1]["content"][0]["input"]["number"], 1);
        assert_eq!(messages["messages"][2]["content"][1]["tool_use_id"], "b");
        assert_eq!(messages["tools"][0]["input_schema"]["type"], "object");
    }

    #[test]
    fn messages_assembles_tools_only_after_native_stop_and_counts_cache_usage() {
        let mut stream = NativeStream::default();
        let mut out = Completion::default();
        for event in [
            json!({"type":"message_start","message":{"usage":{"input_tokens":5,"cache_read_input_tokens":10,"cache_creation_input_tokens":2,"output_tokens":0}}}),
            json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"正在查询"}}),
            json!({"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"read","input":{}}}),
            json!({"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"n\":"}}),
            json!({"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"1}"}}),
            json!({"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":4}}),
        ] {
            stream
                .accept(Protocol::Messages, &event.to_string(), &mut out)
                .unwrap();
            assert!(!out.done);
        }
        stream
            .accept(Protocol::Messages, "[DONE]", &mut out)
            .unwrap();
        assert!(!out.done);
        stream
            .accept(Protocol::Messages, r#"{"type":"message_stop"}"#, &mut out)
            .unwrap();
        assert!(out.done && out.usage_received);
        assert_eq!(out.content, "正在查询");
        assert_eq!(out.usage, (17, 4));
        assert_eq!(out.tools[&1]["function"]["arguments"], "{\"n\":1}");
    }

    #[test]
    fn responses_preserves_encrypted_context_only_for_the_same_route() {
        let protocol = Protocol::Responses;
        let route = protocol.route("https://gateway.example/v1", "same-model");
        let mut stream = NativeStream::default();
        let mut out = Completion::default();
        let event = json!({"type":"response.completed","response":{"status":"completed","output":[
            {"type":"reasoning","id":"rs_1","summary":[],"encrypted_content":"opaque"},
            {"type":"message","content":[{"type":"output_text","text":"hello"}]},
            {"type":"function_call","id":"fc_1","call_id":"call_1","name":"read","arguments":"{}"}
        ],"usage":{"input_tokens":10,"output_tokens":7}}});
        stream
            .accept(protocol, &event.to_string(), &mut out)
            .unwrap();
        assert!(out.done && out.usage_received);
        assert_eq!(out.content, "hello");
        assert_eq!(out.usage, (10, 7));
        assert_eq!(out.tools[&2]["id"], "call_1");
        let body = json!({"model":"same-model","messages":[{"role":"assistant","content":"hello","protocol_context":stream.context(&route)}]});
        assert_eq!(
            protocol.body(body.clone(), &route).unwrap()["input"][0]["encrypted_content"],
            "opaque"
        );
        assert_eq!(
            protocol.body(body.clone(), "other-route").unwrap()["input"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert!(
            Protocol::ChatCompletions.body(body, &route).unwrap()["messages"][0]
                .get("protocol_context")
                .is_none()
        );
    }

    #[test]
    fn incomplete_or_invalid_tools_never_become_executable() {
        let mut out = Completion::default();
        let mut stream = NativeStream::default();
        stream.accept(Protocol::Responses, r#"{"type":"response.incomplete","response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"output":[{"type":"function_call","call_id":"c","name":"write","arguments":"{"}]}}"#, &mut out).unwrap();
        assert!(out.done && out.tools.is_empty());
        assert_eq!(out.finish_reason.as_deref(), Some("length"));
        let mut out = Completion::default();
        assert!(stream.accept(Protocol::Responses, r#"{"type":"response.completed","response":{"output":[{"type":"function_call","call_id":"c","name":"write","arguments":"{"}]}}"#, &mut out).is_err());
        assert!(!out.done);
    }

    #[test]
    fn reads_protocol_specific_non_stream_responses() {
        let reply = Protocol::Messages.parse_reply(&json!({"content":[{"type":"text","text":"ok"}],"usage":{"input_tokens":3,"output_tokens":1}})).unwrap();
        assert_eq!((reply.content.as_str(), reply.usage), ("ok", (3, 1)));
        let reply = Protocol::Responses.parse_reply(&json!({"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}],"usage":{"input_tokens":4,"output_tokens":2}})).unwrap();
        assert_eq!((reply.content.as_str(), reply.usage), ("ok", (4, 2)));
        assert!(Protocol::Responses
            .parse_reply(&json!({"status":"failed","error":{"code":"bad"}}))
            .is_err());
    }
}
