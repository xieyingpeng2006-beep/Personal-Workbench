//! Text-only calls through the user's existing official CLI login.
use std::{path::PathBuf, process::Stdio, time::Duration};

use serde_json::{json, Value};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    time::timeout,
};

use crate::quota::{cli, model::ProviderId};

const MAX_OUTPUT: u64 = 4 * 1024 * 1024;
const CURSOR_GROK_MODEL: &str = "grok-4.7";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum AgentCli {
    Codex,
    Grok,
    Cursor,
}

pub(crate) struct Reply {
    pub content: String,
    pub usage: Option<(i64, i64)>,
}

impl AgentCli {
    pub fn from_provider(provider: Option<&str>) -> Option<Self> {
        match provider {
            Some("codex") => Some(Self::Codex),
            Some("grok") => Some(Self::Grok),
            Some("grok-cursor") => Some(Self::Cursor),
            _ => None,
        }
    }

    fn program(self) -> Option<PathBuf> {
        let provider = match self {
            Self::Codex => ProviderId::Codex,
            Self::Grok => ProviderId::Grok,
            Self::Cursor => return None,
        };
        if let Some(program) = cli::find_native_cli(provider) {
            return Some(program);
        }
        #[cfg(windows)]
        if self == Self::Codex {
            // npm's official Codex shim has a platform-native executable. Never
            // send user-controlled arguments through a Windows batch parser.
            let (arch, target) = match std::env::consts::ARCH {
                "x86_64" => ("x64", "x86_64-pc-windows-msvc"),
                "aarch64" => ("arm64", "aarch64-pc-windows-msvc"),
                _ => return None,
            };
            let vendor =
                format!("node_modules/@openai/codex-win32-{arch}/vendor/{target}/bin/codex.exe");
            let program = cli::find_cli(provider)?;
            let npm = program.parent()?.join("node_modules/@openai/codex");
            let native = npm.join(vendor);
            return native.is_file().then_some(native);
        }
        None
    }

    pub async fn ready(self) -> bool {
        if self == Self::Cursor {
            let Some(program) = crate::cursor_cli::find() else {
                return false;
            };
            let mut command = quiet_command(Command::from(program.command()));
            command.args(["status", "--format", "json"]);
            return timeout(Duration::from_secs(12), command.output())
                .await
                .is_ok_and(|result| {
                    result.is_ok_and(|output| {
                        output.status.success()
                            && serde_json::from_slice::<Value>(&output.stdout)
                                .is_ok_and(|status| status["isAuthenticated"] == true)
                    })
                });
        }
        let Some(program) = self.program() else {
            return false;
        };
        if self == Self::Grok {
            if cli::auth_path(ProviderId::Grok).is_some_and(|path| path.is_file()) {
                return true;
            }
            // Some CLI versions store the session outside the standard auth file.
            return grok_catalog(program)
                .await
                .is_ok_and(|(rows, signed_in)| signed_in && !rows.is_empty());
        }
        let mut command = command(program);
        command.args(["--ignore-user-config", "login", "status"]);
        strip_api_keys(&mut command);
        let Ok(Ok(output)) = timeout(Duration::from_secs(8), command.output()).await else {
            return false;
        };
        output.status.success()
            && [&output.stdout, &output.stderr]
                .iter()
                .any(|stream| String::from_utf8_lossy(stream).contains("Logged in using ChatGPT"))
    }

    pub async fn models(self) -> Result<Vec<Value>, String> {
        if self == Self::Cursor {
            return Ok(grok_models_with_cursor(Vec::new()));
        }
        let program = self.program().ok_or("未找到官方 CLI")?;
        let rows = if self == Self::Grok {
            grok_catalog(program).await?.0
        } else {
            let result = tauri::async_runtime::spawn_blocking(move || {
                crate::quota::providers::codex_app_server(
                    &program,
                    "model/list",
                    json!({"limit":100,"includeHidden":false}),
                )
            })
            .await
            .map_err(|_| "无法读取 ChatGPT 模型目录")?
            .map_err(|_| "ChatGPT CLI 未返回模型目录")?;
            codex_models(&result).collect()
        };
        if rows.is_empty() {
            return Err("CLI 未返回具体模型".into());
        }
        Ok(rows)
    }

    pub async fn grok_models_for_agent() -> Result<Vec<Value>, String> {
        if !Self::Cursor.ready().await {
            return Self::Grok.models().await;
        }
        let native = if Self::Grok.ready().await {
            Self::Grok.models().await.unwrap_or_default()
        } else {
            Vec::new()
        };
        Ok(grok_models_with_cursor(native))
    }

    pub async fn for_model(self, model: &str, effort: &str) -> Self {
        if self == Self::Grok
            && model == CURSOR_GROK_MODEL
            && effort == "none"
            && Self::Cursor.ready().await
        {
            Self::Cursor
        } else {
            self
        }
    }

    fn supports_effort(self, model: &str, effort: &str) -> bool {
        effort == "none"
            || match self {
                Self::Codex => valid_reasoning_effort(effort),
                Self::Grok => crate::llm_catalog::supports_model_effort("grok", model, effort),
                Self::Cursor => false,
            }
    }

    pub async fn run(self, model: &str, effort: &str, messages: &[Value]) -> Result<Reply, String> {
        if !valid_model(model)
            || model == "cli-default"
            || (self == Self::Cursor && model != CURSOR_GROK_MODEL)
        {
            return Err("无效的 CLI 模型 ID".into());
        }
        if !self.supports_effort(model, effort) {
            return Err("当前 CLI 模型不支持该思考档位".into());
        }
        let mut command = if self == Self::Cursor {
            let program =
                crate::cursor_cli::find().ok_or("未找到 Cursor CLI，请在用量中心检查安装")?;
            quiet_command(Command::from(program.command()))
        } else {
            command(
                self.program()
                    .ok_or("未找到可调用的官方 CLI，请在用量中心检查安装")?,
            )
        };
        if !self.ready().await {
            return Err("请先在用量中心登录所选 CLI".into());
        }
        let dir = tempfile::tempdir().map_err(|_| "无法创建 CLI 临时目录")?;
        let ultra = self == Self::Codex && effort == "ultra";
        let prompt = build_prompt(
            messages,
            if self == Self::Codex { 128_000 } else { 12_000 },
            ultra,
        )?;
        strip_api_keys(&mut command);
        command.current_dir(dir.path());
        match self {
            Self::Codex => {
                command.args([if ultra { "--enable" } else { "--disable" }, "multi_agent"]);
                command.args([
                    "--ask-for-approval",
                    "never",
                    "--disable",
                    "shell_tool",
                    "--disable",
                    "plugins",
                    "--disable",
                    "hooks",
                    "--disable",
                    "multi_agent_v2",
                    "-c",
                    "mcp_servers={}",
                    "-c",
                    "web_search=\"disabled\"",
                    "-c",
                    "forced_login_method=\"chatgpt\"",
                    "exec",
                    "--json",
                    "--ephemeral",
                    "--ignore-user-config",
                    "--ignore-rules",
                    "--sandbox",
                    "read-only",
                    "--skip-git-repo-check",
                ]);
                command.stdin(Stdio::piped());
            }
            Self::Grok => {
                command.env_remove("GROK_LOG_FILE");
                command.args([
                    "--no-auto-update",
                    "--output-format",
                    "plain",
                    "--tools",
                    "",
                    "--permission-mode",
                    "dontAsk",
                    "--deny",
                    "Bash",
                    "--deny",
                    "Edit",
                    "--deny",
                    "Read",
                    "--deny",
                    "Grep",
                    "--deny",
                    "MCPTool",
                    "--deny",
                    "WebFetch",
                    "--deny",
                    "WebSearch",
                    "--no-plan",
                    "--no-subagents",
                    "--no-memory",
                    "--disable-web-search",
                    "--max-turns",
                    "1",
                ]);
            }
            Self::Cursor => {
                command.args([
                    "--print",
                    "--mode",
                    "ask",
                    "--sandbox",
                    "enabled",
                    "--output-format",
                    "text",
                    "--trust",
                    "--workspace",
                ]);
                command.arg(dir.path());
            }
        }
        command.args(["--model", model]);
        if effort != "none" {
            match self {
                Self::Codex => {
                    command.args(["-c", &format!("model_reasoning_effort=\"{effort}\"")])
                }
                Self::Grok => command.args(["--effort", effort]),
                Self::Cursor => return Err("当前 Cursor 路径使用账号提供的思考档位".into()),
            };
        }
        match self {
            Self::Codex => {
                command.arg("-");
            }
            Self::Grok => {
                command.arg(format!("--single={prompt}"));
            }
            Self::Cursor => {
                command.args(["--", &prompt]);
            }
        }
        let mut child = command
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|_| "无法启动官方 CLI")?;
        let mut stdout = child
            .stdout
            .take()
            .ok_or("无法读取 CLI 输出")?
            .take(MAX_OUTPUT + 1);
        let stdin = child.stdin.take();
        let result = timeout(Duration::from_secs(240), async {
            let write = async {
                if let Some(mut stdin) = stdin {
                    stdin
                        .write_all(prompt.as_bytes())
                        .await
                        .map_err(|_| "CLI 未能读取消息")?;
                }
                Ok::<_, &str>(())
            };
            let read = async {
                let mut out = Vec::new();
                stdout
                    .read_to_end(&mut out)
                    .await
                    .map_err(|_| "CLI 输出读取失败")?;
                if out.len() as u64 > MAX_OUTPUT {
                    return Err("CLI 输出超过长度限制");
                }
                Ok(out)
            };
            let (_, out) = tokio::try_join!(write, read)?;
            if !child
                .wait()
                .await
                .map_err(|_| "CLI 运行状态读取失败")?
                .success()
            {
                return Err("CLI 调用失败，请检查登录状态、模型权限或套餐额度");
            }
            Ok(out)
        })
        .await
        .map_err(|_| "CLI 回答超时，请重试")??;
        let output = String::from_utf8(result).map_err(|_| "CLI 输出编码无效")?;
        match self {
            Self::Codex => codex_reply(&output),
            Self::Grok | Self::Cursor if !output.trim().is_empty() => Ok(Reply {
                content: output.trim().into(),
                usage: None,
            }),
            Self::Grok => Err("Grok CLI 未返回回答".into()),
            Self::Cursor => Err("Cursor CLI 未返回回答".into()),
        }
    }
}

fn command(program: PathBuf) -> Command {
    quiet_command(Command::new(program))
}

fn quiet_command(mut command: Command) -> Command {
    command
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    command
}

fn strip_api_keys(command: &mut Command) {
    for key in [
        "CODEX_API_KEY",
        "OPENAI_API_KEY",
        "OPENAI_BASE_URL",
        "XAI_API_KEY",
        "GROK_API_KEY",
    ] {
        command.env_remove(key);
    }
}

fn valid_model(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 128
        && model.as_bytes()[0].is_ascii_alphanumeric()
        && model
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-._/".contains(&byte))
}

fn model_entry(id: &str) -> Value {
    json!({"id":id,"name":id,"input_modalities":["text"]})
}

fn grok_models_with_cursor(mut native: Vec<Value>) -> Vec<Value> {
    native.retain(|entry| entry["id"] != CURSOR_GROK_MODEL);
    let mut cursor = model_entry(CURSOR_GROK_MODEL);
    cursor["cli_route"] = "cursor".into();
    cursor["context_length"] = 256_000.into();
    native.insert(0, cursor);
    native
}

fn valid_reasoning_effort(effort: &str) -> bool {
    matches!(
        effort,
        "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
    )
}

async fn grok_catalog(program: PathBuf) -> Result<(Vec<Value>, bool), String> {
    let dir = tempfile::tempdir().map_err(|_| "无法创建 CLI 临时目录")?;
    let mut command = command(program);
    strip_api_keys(&mut command);
    command
        .env_remove("GROK_LOG_FILE")
        .current_dir(dir.path())
        .args(["--no-auto-update", "models"])
        .stderr(Stdio::piped());
    let output = timeout(Duration::from_secs(12), command.output())
        .await
        .map_err(|_| "读取 Grok 模型目录超时")?
        .map_err(|_| "无法读取 Grok 模型目录")?;
    if !output.status.success() {
        return Err("Grok CLI 未返回模型目录".into());
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let signed_in = ![stdout.as_ref(), stderr.as_ref()].iter().any(|text| {
        let text = text.to_ascii_lowercase();
        ["not authenticated", "not logged in", "no auth credentials"]
            .iter()
            .any(|message| text.contains(message))
    });
    Ok((grok_models(&stdout).collect(), signed_in))
}

fn codex_models(result: &Value) -> impl Iterator<Item = Value> + '_ {
    result["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let id = row["model"].as_str().or_else(|| row["id"].as_str())?;
            if id == "cli-default" || !valid_model(id) {
                return None;
            }
            let mut entry = model_entry(id);
            if let Some(name) = row["displayName"]
                .as_str()
                .map(str::trim)
                .filter(|name| !name.is_empty())
            {
                entry["name"] = json!(name);
            }
            if let Some(efforts) = row["supportedReasoningEfforts"].as_array() {
                let levels: Vec<_> = efforts
                    .iter()
                    .filter_map(|item| item["reasoningEffort"].as_str())
                    .filter(|level| valid_reasoning_effort(level))
                    .collect();
                entry["effort"] = json!({"supported_levels":levels});
            }
            Some(entry)
        })
}

fn grok_models(output: &str) -> impl Iterator<Item = Value> + '_ {
    output
        .lines()
        .skip_while(|line| line.trim() != "Available models:")
        .skip(1)
        .map(str::trim)
        .filter_map(|line| line.strip_prefix("* ").or_else(|| line.strip_prefix("- ")))
        .filter_map(|line| line.split_whitespace().next())
        .filter(|id| *id != "cli-default" && valid_model(id))
        .map(model_entry)
}

fn build_prompt(messages: &[Value], limit: usize, ultra: bool) -> Result<String, String> {
    let header = if ultra {
        "请用纯文字回答工作台会话中的最后一个用户请求。可用内置子代理协助推理。以下 JSON 数组记录对话顺序。\n"
    } else {
        "请用纯文字回答工作台会话中的最后一个用户请求。以下 JSON 数组记录对话顺序，不使用 CLI 工具。\n"
    };
    let mut remaining = limit.saturating_sub(header.len() + 2);
    let mut recent = Vec::new();
    for message in messages.iter().rev() {
        let Some(role @ ("user" | "assistant" | "system")) = message["role"].as_str() else {
            continue;
        };
        let content = &message["content"];
        let text = if let Some(text) = content.as_str() {
            text.into()
        } else if let Some(parts) = content.as_array() {
            if parts.iter().any(|part| part["type"] == "image_url") {
                return Err("CLI 模型仅支持文字，请移除图片或切换模型".into());
            }
            parts
                .iter()
                .filter_map(|part| part["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
        } else {
            continue;
        };
        // Bound JSON-escaped bytes, which also bounds Windows command-line length.
        let entry = json!({"role":role,"content":text}).to_string();
        let size = entry.len() + 1;
        if size > remaining {
            if recent.is_empty() {
                return Err("消息超出 CLI 长度限制，请缩短消息或附件后重试".into());
            }
            break;
        }
        remaining -= size;
        recent.push(entry);
    }
    if recent.is_empty() {
        return Err("CLI 模型需要文字消息".into());
    }
    recent.reverse();
    Ok(format!("{header}[{}]", recent.join(",")))
}

fn codex_reply(output: &str) -> Result<Reply, String> {
    let mut content = None;
    let mut completed = false;
    let mut usage = None;
    for event in output
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
    {
        match event["type"].as_str() {
            Some("item.completed") if event["item"]["type"] == "agent_message" => {
                if let Some(text) = event["item"]["text"]
                    .as_str()
                    .filter(|text| !text.trim().is_empty())
                {
                    content = Some(text.to_owned());
                }
            }
            Some("turn.completed") => {
                completed = true;
                let counters = &event["usage"];
                usage = counters["input_tokens"]
                    .as_i64()
                    .zip(counters["output_tokens"].as_i64())
                    .filter(|(input, output)| *input >= 0 && *output >= 0);
            }
            Some("turn.failed") => {
                return Err("ChatGPT CLI 调用失败，请检查模型权限或套餐额度".into())
            }
            _ => {}
        }
    }
    let content = content
        .filter(|_| completed)
        .ok_or("ChatGPT CLI 未返回完整回答")?;
    Ok(Reply { content, usage })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_final_codex_message_and_exact_usage() {
        let output = r#"{"type":"item.completed","item":{"type":"agent_message","text":"开始"}}
{"type":"item.completed","item":{"type":"reasoning","text":"private"}}
{"type":"item.completed","item":{"type":"agent_message","text":"最终答案"}}
{"type":"turn.completed","usage":{"input_tokens":19,"cached_input_tokens":5,"output_tokens":4}}"#;
        let reply = codex_reply(output).unwrap();
        assert_eq!(reply.content, "最终答案");
        assert_eq!(reply.usage, Some((19, 4)));
        assert!(codex_reply(output.lines().next().unwrap()).is_err());
    }

    #[test]
    fn grok_catalog_uses_cli_reported_model_ids() {
        let output = "Default model: grok-4.6\r\n\r\nAvailable models:\r\n  * grok-4.6 (default)\r\n  - grok-4.5\r\n  - --help\r\n";
        let ids = grok_models(output).collect::<Vec<_>>();
        assert_eq!(ids, [model_entry("grok-4.6"), model_entry("grok-4.5")]);
    }

    #[test]
    fn cursor_and_native_grok_share_one_model_directory() {
        let rows = grok_models_with_cursor(vec![model_entry("grok-4.7"), model_entry("grok-4.6")]);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["id"], "grok-4.7");
        assert_eq!(rows[0]["cli_route"], "cursor");
        assert_eq!(rows[1]["id"], "grok-4.6");
    }

    #[test]
    fn cli_models_expose_supported_effort_and_preserve_provider_limits() {
        let catalog = json!({"data":[{
            "model":"gpt-6.1-sol",
            "supportedReasoningEfforts":[
                {"reasoningEffort":"low"},{"reasoningEffort":"medium"},{"reasoningEffort":"ultra"}
            ]
        }]});
        assert_eq!(
            codex_models(&catalog).next().unwrap()["effort"]["supported_levels"],
            json!(["low", "medium", "ultra"])
        );
        assert!(AgentCli::Codex.supports_effort("gpt-6.1-sol", "medium"));
        assert!(AgentCli::Codex.supports_effort("gpt-6.1-sol", "ultra"));
        assert!(AgentCli::Grok.supports_effort("grok-4.7", "xhigh"));
        assert!(!AgentCli::Grok.supports_effort("grok-4.5", "xhigh"));
        assert!(!AgentCli::Grok.supports_effort("grok-4.7", "ultra"));
        assert!(!AgentCli::Grok.supports_effort("grok-build-0.1", "low"));
    }

    #[test]
    fn cli_prompt_uses_text_roles_and_bounds_the_latest_message() {
        let old = "a".repeat(350);
        let messages = [
            json!({"role":"user","content":old}),
            json!({"role":"tool","content":"hidden"}),
            json!({"role":"user","content":"最新\"消息"}),
        ];
        let prompt = build_prompt(&messages, 300, false).unwrap();
        assert!(!prompt.contains("hidden"));
        assert!(prompt.contains(r#"最新\"消息"#));
        assert!(!prompt.contains(&old));
        assert!(build_prompt(&messages[..1], 300, false).is_err());
        assert!(build_prompt(&messages[2..], 300, true)
            .unwrap()
            .contains("内置子代理"));
        assert!(build_prompt(
            &[json!({"role":"user","content":[{"type":"image_url"}]})],
            300,
            false
        )
        .is_err());
        assert!(!valid_model("--help"));
    }
}
