# 多服务商 API、自动模型目录与统一选择器

> 2026-11-02 最新助手资料、默认 low、模型身份回答、960px 阅读列、跟随滚动和右侧产物预览，见 [AGENT_PERSONALIZATION_PREVIEW.md](AGENT_PERSONALIZATION_PREVIEW.md)。下文为此前实现记录。

更新：2026-11-01。参考 AIQuotaCenter 的服务商与地域划分；只读取其源码，不迁移其账号、数据库或密钥。

## 使用方式

1. 设置 → AI 服务商，选择 DeepSeek、Kimi、智谱 GLM 或千问，保存对应按量 API Key。
2. Chat 自定义 API 或 Work 输入区 → 模型与思考强度 → 选择模型，切换服务商。各家独立记忆所选模型。
3. 内置目录自动同步，无需手动刷新。要固定使用其他或旧版本，点“添加自定义模型”，填写官方模型 ID 和可选显示名称；自定义项不会随目录更新被替换。

所有服务商复用 DeepSeek 的紧凑模型卡片、思考滑轨、手动闪电及流光动效。档位依模型能力显示；未知模型仅用模型默认。原有 Chat 官网版、API 版、Work、抽屉、草稿、附件、会话、上下文、用量和文件产物保留。

## 自动同步与替换规则

- 首次打开已配置的服务商、切换服务商后立即同步；保持打开时每小时同步，离开一小时后回到窗口及网络恢复也触发同步。未配 Key 使用随程序发布的官方快照。
- DeepSeek / Kimi 请求官方 `/models`；GLM 读取官方模型概览 Markdown；千问优先兼容接口 `/models`，仅在 404/405 时转到千问 AI 官方文档或百炼原生分页目录。鉴权失败不换接口重试。
- 内置列表按已识别的主流系列选择最新版本：DeepSeek Flash/Pro、Kimi 主力/高速/代码、GLM 主力/Flash/FlashX、Qwen Flash/Max/Plus/Coder。名称、可用能力与上下文优先使用官方元数据。
- 同系列发现新版本时，替换内置旧版本，并升级当前选择；保持支持的思考档位，否则使用新模型默认。较旧或不完整目录不得降级选中模型。已经发出的整轮请求使用启动时的模型参数快照，工具往返不被中途改写。
- 自定义模型按服务商独立保存（每家最多 32 个）。即使其 ID 与内置旧模型相同，也按用户固定选择处理，不升级、不删除。删除当前自定义项后回到可用内置项；删除与内置重名的自定义项则恢复内置展示。
- 同步失败保留已有目录和选择；没有缓存时使用内置快照。模型 ID 不符合格式、空目录、异常文档、分页不完整、超时均不覆盖缓存。用户仍可添加有效官方 ID。
- 当前家族识别按版本编号管理稳定模型，不将带日期快照、专用变体自动替换成另一种用途。未来厂商改变命名格式或文档结构时可能需要更新适配器；自定义模型仍可补充。目录同步不是付费推理可用性的证明。

## 本轮官方快照及参数

| 服务商 | 内置最新/主流系列 | 思考参数 |
| --- | --- | --- |
| DeepSeek | 稳定别名 deepseek-flash（V4.1-Flash-1017）、deepseek-v4-pro（0813） | 默认 low；low / high / max；旧自定义 ID 默认不强加新参数 |
| Kimi | K3.1 Pro / Pro Highspeed、K2.7 Code；K3、K2.6 可自定义保留 | K3/3.1 low / high / max，默认 max；未核实的模型使用默认 |
| GLM | 5.3、5.3 Flash、5.3 FlashX；4.7 Flash 可自定义保留 | 5.3 low / high / max；5.2 只 high / max |
| 千问 | 3.8 Flash / Max、3.7 Plus | 3.8 实际 low / medium / xhigh；滑轨显示对应名称，Max 映射 xhigh |

能力只使用官方目录元数据或已核实快照；不根据名字猜测图片支持、上下文大小或未知模型思考参数。新增版本未提供参数元数据时使用默认，不能宣称所有模型具备相同能力。

官方核对来源（2026-11-01）：

- [DeepSeek 模型与价格](https://api-docs.deepseek.com/quick_start/pricing/)、[模型列表](https://api-docs.deepseek.com/api/list-models/)
- [Kimi 模型总览](https://platform.kimi.com/docs/api/models-overview)、[对话接口](https://platform.kimi.com/docs/api/chat)
- [GLM 模型概览](https://docs.bigmodel.cn/cn/guide/start/model-overview)、[对话补全](https://docs.bigmodel.cn/api-reference/模型-api/对话补全)
- [千问 OpenAI 兼容接口](https://platform.qianwenai.com/docs/api-reference/chat/openai-chat)、[Key 准备](https://platform.qianwenai.com/docs/api-reference/preparation/api-key)
- [百炼地域兼容接口](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)、[百炼模型目录](https://help.aliyun.com/zh/model-studio/list-models)

## 地域、凭证与请求

- Kimi 国内 / 国际；千问 AI 平台及百炼北京 / 新加坡 / 弗吉尼亚 / 东京。百炼工作空间域名只接受合法 ID；北京和新加坡兼容旧域名。不同平台/地域 Key 不互用。
- 不接入 CLI 登录凭证、Coding/Token Plan 专用套餐、阿里云账号 AccessKey 或任意自定义代理 URL。AIQuotaCenter 的余额查询凭证和推理 API Key 不混用。
- 新保存的四家 Key 使用 Windows DPAPI 加密，写入应用配置目录 `llm-{provider}.json`；原子替换失败保留原文件，前端仅显示已配置状态。旧 `deepseek.key` 仅兼容读取，无新配置时回退；保存新 Key 后不再使用旧文件，但不自动删除旧文件。删除操作写空槽并清理旧 DeepSeek Key，防止旧凭证复活。
- 固定官方端点、Bearer 认证、禁用重定向；公共文档请求不带 Key。错误不回显上游响应体。不同服务商请求/迟到事件/目录响应隔离。
- Rust 保持唯一用量记账入口；无真实 usage 不估算。非 DeepSeek 的用量型号带服务商前缀，缺失 usage 显示统计未包含。
- “测试调用（计费）”必须用户主动点击；本轮没有用真实 Key 进行付费推理。

## 实现位置

- `src/lib/agentModelCatalog.json`：前后端共用官方快照与参数能力。
- `src/lib/agentModels.ts` / `src/hooks/useAgentModels.ts`：型号筛选、自动替换、缓存、自定义列表与偏好。
- `src/components/AgentModelPicker.tsx` / `AgentProviderSettings.tsx`：共享模型 UI、服务商密钥界面。
- `src-tauri/src/llm_catalog.rs` / `llm_providers.rs`：官方目录、固定端点、DPAPI 与配置隔离。
- `src-tauri/src/deepseek.rs`：兼容原有 IPC 的多服务商请求适配、流式与用量。

## 验证与续接

- 修改前恢复点：`checkpoint/agent-providers-before-20261101`，基线 `49c434c`。
- 全量前端 498 项；Rust 249 项通过、7 项按原约定忽略；前端构建、严格 Clippy、Rust 构建通过。最终日志位于父目录 `.codex-checkpoints/agent-providers-20261101/`。
- 测试覆盖加密写回/隔离/删除、端点地域、实际 loopback HTTP Bearer/SSE、参数映射、工具上下文、迟到 Key/目录响应、每小时替换、不降级、自定义旧型号保留及删除。
- 隔离 Edge：1440×900、960×640，亮暗共四场景通过；148 张截图。保留原有 96 张回归，增加各家设置、模型、思考、自定义表单；浏览器 API 全为合成 IPC，无真实凭证。`browser/report.json` 无页面错误，抽样图像已查看。
- 原生开发版 `npm run tauri dev` 已启动，主页渲染与切换设置页响应已观察；仅作原生启动/导航检查，不等同真实服务商推理或全流程人工验收。
- 未进行真实付费推理、四家账号端到端验收或安装包构建/安装。余额聚合不属于本轮新增推理 Key 支持范围。
