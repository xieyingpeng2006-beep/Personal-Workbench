# Work 通用文件与 ElevenLabs 音频（2026-11-01）

本轮用户授权：Work 输入/输出扩展到办公文档、PDF、Markdown、歌曲和通用文件；歌曲包含转录/歌词、转换与完整人声歌曲生成；用户明确选择 ElevenLabs 官方服务。此前模型选择器与闪电动效保持。

## 实际支持范围

| 类型 | 输入 | 输出 |
| --- | --- | --- |
| PPTX / DOCX / XLSX | 提取可读正文/单元格，保留原文件 | 真正可编辑 Office 文件（沿用已有生成器） |
| PDF | 文本型 PDF 正文提取；扫描件需要另行 OCR | 中文/英文文本排版、自动分页、嵌入 Noto Sans SC 字体 |
| MD / TXT / CSV / JSON / XML / HTML / SVG / 代码等 | 文本提取，限制上下文长度 | UTF-8 文本；JSON 校验；保留代码扩展名 |
| ODT / ODS / ODP | 解压受限的 content.xml 提取段落 | 可生成上述办公/文本格式；不声称原布局无损转换 |
| ZIP | 列出目录，不执行或释放内部文件 | 从最多 100 项安全相对路径及文本内容生成真实 ZIP |
| 音频 | 原文件和可读标签；按用户任务调用官方转录 | 原样导出、可解码音频转 16-bit PCM WAV、官方歌曲生成 MP3 |
| 语音/歌词 | ElevenLabs Scribe v2，支持服务接受的音频/视频 | TXT、逐词时间戳 SRT/LRC，完整内容保存在原始产物文件 |
| 未识别二进制、旧版 DOC/PPT/XLS、其他格式 | 保留原文件并明确未解析 | 原样字节导出；通用 binary 工具可写入准确 Base64 字节 |

“任意类型”是通用文件保留和字节输出，不等于所有格式均可语义理解或任意格式互转。视频没有画面理解/视频生成，扫描件没有 OCR，旧二进制 Office 不解析，RAR/7z 不解压，音频转换仅输出 WAV 且受 WebView 解码器支持限制。转录歌词不等于曲库识曲，不保证歌曲身份。当前工具不调用任意终端，也不自动打开或执行产物。

## 使用

1. 设置中配置 DeepSeek（Work 推理沿用 API），另在“ElevenLabs 音频服务”填写自己的 Key。Key 只保存本机，不能贴进聊天或仓库。
2. Work 通过文件选择、粘贴或拖拽添加文件，或先连接工作区。直接描述生成、转录、转换或原样导出目标。
3. 产物卡提供另存为；已连接工作区自动保存新文件，同名文件生成新版本，不覆盖原文件。重开会话仍可读取已保存的原始字节。
4. 人声歌曲需在描述中说明语言、人声与风格/歌词；纯音乐使用 instrumental。官方响应与账户权限决定最终结果，不保证人声强制生成。

## 数据与边界

- `agent_media.rs` 在应用数据目录 `work-files` 保存 SHA-256 命名的原文件；只接受 64 位小写十六进制引用，读取时重新校验，写入复用原子替换并串行限额。相同内容去重，损坏缓存允许重新添加恢复。
- 单个保留/输出文件最多 32 MiB；文件库总上限 1 GiB；不自动删除旧文件。整理文件库前需自行备份，删除文件会使会话引用失效。该文件库不属于现有业务 JSON 备份。
- 自动工作区读取仍保持 20 MiB 上限、目录授权及密钥/数据库/备份过滤；正文提取保持 60,000 字符等现有上限。大附件可以保留，但不承诺全量进入模型上下文。
- 会话 SQLite 只存引用与正文摘要，不塞入非图片二进制 Base64。新生成的 Office/PDF/音频也缓存实际字节，另存为读取原产物，不重新生成。文件缓存成功但会话保存失败时显示保存错误，可能留下可回收的未引用文件。
- 文件名校验保留 Windows 保留名/路径限制，允许任意扩展名与无扩展名；普通文本不能伪装 PDF/Office/音视频。文本、SVG、HTML、脚本等只保存，不执行，不用 innerHTML 预览。
- 音频 Key 位于应用配置目录 `elevenlabs.key`，沿用本机文件存储方式，未宣称凭证加密。前端只能读“是否配置”，不读取 Key 内容。删除/保存均反馈真实结果。
- 固定 HTTPS 官方端点、禁止重定向、10 分钟超时、响应体大小限制；错误不透传服务正文或密钥。`Requests` 按窗口/请求取消，停止/卸载/删会话后不提交迟到产物。停止本地等待不能保证上游停止生成或不计费，失败不自动重试付费调用。
- 转录将所选文件发送 ElevenLabs，生成发送用户描述，按账户服务用量收费；设置文案说明传输与计费。没有把音频账单伪装成 DeepSeek Token 用量。
- PDF 完整嵌入静态 Noto Sans SC Regular（约 6.5 MB PDF 字体开销）；fontkit 子集在实际渲染中出现缺字，因此不启用子集。200 页上限；不支持的字符明确报错。

## 验证记录

- 检查点：`WORKBENCH_ROOT\.codex-checkpoints\work-file-io-20261031\before.bundle`，实施前 HEAD `d0c2382`。
- 前端：490 项 / 55 文件全量回归；新用例覆盖字节原样导出、当前会话引用边界、WAV 声道/采样、模拟歌曲/转录返回、取消迟到响应、ODF/ZIP、PDF 分页/字体、JSON/代码/ZIP/Base64 校验。最终构建通过，仍有既有大分块提示。
- Rust：243 通过、7 忽略；严格 Clippy 和 build 通过。覆盖内容去重/损坏恢复/路径拒绝、音频参数与 multipart、模拟 HTTP 错误脱敏/响应大小、无扩展名与二进制输出保存。
- 隔离 Edge 最终通过 4 个场景、96 张亮暗双尺寸页面截图，无页面错误；使用模拟 IPC/模型/音频服务，覆盖亮暗 × 1440/960、办公/PDF/音频/转录/原文件输出、重开会话另存为；此检查不等于 ElevenLabs 真服务验收。
- PDF 经 Poppler 实际渲染与 pypdf 中文提取检查，已修复“结构有效但显示缺字”的字体问题。字体来源与转换见 `public/fonts/README.md`。
- 桌面开发版窗口已观察；没有填写真实 ElevenLabs Key、没有付费生成/转录，没有安装包验收。真实音频识别质量、人声生成、账号权限与计费仍需用户配置后验收。
- npm audit 当前报告 8 项 moderate，均为既有 ExcelJS → archiver/glob/minimatch 依赖链；本轮 PDF 依赖未出现在该报告中。没有擅自降级 ExcelJS 或全局强制替换不兼容依赖，不能宣称 audit 为 0。

## 官方接口依据

- [ElevenLabs Compose music](https://elevenlabs.io/docs/api-reference/music/compose)：`POST /v1/music`，prompt、music_length_ms、force_instrumental，固定 MP3 输出。
- [ElevenLabs Create transcript](https://elevenlabs.io/docs/api-reference/speech-to-text/convert)：`POST /v1/speech-to-text`，multipart file 与 scribe_v2。
- [pdf-lib](https://pdf-lib.js.org/)：PDF 生成与自定义字体嵌入。
