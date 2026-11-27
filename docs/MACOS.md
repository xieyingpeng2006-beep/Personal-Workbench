# 时弦 macOS 开发

目标为 macOS 14 及以上，分别构建 Apple Silicon 和 Intel 版本。macOS 14 起 WKWebView 可以给 DeepSeek 官方页和 Harness 分配各自的持久化登录数据。Windows 继续从原有入口生成 NSIS 安装包。

## 开发和打包

在目标架构的 Mac 上安装 Xcode Command Line Tools、Node.js 24.9+ 和原生架构的 Rust 工具链，然后从项目根目录运行以下命令。

```sh
npm ci
npm run tauri dev
npm run release
```

产物位于 `src-tauri/target/release/bundle/macos` 和 `src-tauri/target/release/bundle/dmg`。GitHub Actions 中的 **macOS desktop** 工作流分别运行两种架构的测试、打包和归档完整性检查，并用小型 GGUF 检查随包 llama-server 的 CPU 推理。Apple Silicon 运行器暴露 Metal 时也检查 GPU 层确实加载。构建应在与目标一致的原生架构上运行。

使用上述 npm 入口打包。Intel 的入口会排除只随 Apple Silicon 上游归档提供的 Metal 动态库。推理程序和动态库分别放在应用包的 `Contents/MacOS` 与 `Contents/Frameworks`，由 Tauri 进行嵌套代码签名。测试工作流使用临时签名并检查完整签名，开发者证书签名和公证用于对外分发。

本地 Agent 随包携带带校验和的 llama.cpp b12675。Apple Silicon 的自动模式尝试 Metal，启动失败时切换 CPU。Intel 包使用 CPU。模型另行下载或导入，默认在用户的应用数据目录中保存。运行 Rust 测试前执行一次 `npm run local-runtime`，以准备 Tauri 资源。

## 平台差异与验收

- API 和音频服务凭据使用 macOS 钥匙串管理加密密钥。Windows 上加密保存的密钥需要在 Mac 上重新录入。
- Mac 使用系统窗口按钮和菜单栏入口。原生系统设置、音量和静音走 Mac 接口。媒体控制使用 WKWebView 的 Media Session。
- Agent 录音和系统语音识别有 macOS 权限用途声明。内置工作台可以发起麦克风权限请求，官方网页和音乐登录子窗口不共享这个权限。
- 内置桌宠在 Mac 上播放透明 WebP 动画。动作出错时保留上一段画面或显示静态状态图。自定义素材由 WKWebView 按支持的格式播放。
- Work 可跨平台预览并编辑已有 `.xlsx` 和 `.xlsm` 的指定单元格。确认后保留原文件备份，再核验并替换工作簿。公式由表格应用重新计算，宏部件按原字节保留。带文档签名、加密、受保护单元格及涉及合并区域或多格公式的操作会返回具体限制。
- 已安装 Codex、Grok 或 Cursor CLI 时，用量中心的登录按钮会在 macOS「终端」中开始相应的登录流程。从 Finder 启动时，CLI 检测包含常见 Homebrew 和用户目录。
- 选择 `.app` 时会读取应用的原生图标。支持关联的内置网站入口会优先打开已安装的应用，未安装或启动失败时打开原网址。
- WKWebView 确认支持 Ogg Vorbis 和 Ogg Opus 时直接播放。较旧系统或支持不确定时，将这两类本地文件转换为可拖动进度的临时 WAV。源文件保持原样，无需安装解码工具。兼容解码上限为 256 MiB 源文件及 1 GiB 临时音频。
- PDF 使用 PDF.js 的兼容构建，较旧 WKWebView 的文本读取和页面预览仍需实测。

原生验收应在两种架构的 Mac 上检查应用启动和窗口恢复、钥匙串保存后重启、联网及离线 Agent、本地音乐导入和拖动进度、官方登录窗口、桌宠透明动画和工作区文件保存。Metal 推理和系统媒体控制需在有实际 GPU 和媒体输出的 Mac 上验证。对外分发前还需要给应用及随包推理组件做发布签名，并完成 Apple 公证。

本地音乐应在 macOS 14 验证 Vorbis 和 Opus 的兼容播放与拖动进度，并在新版系统验证直接播放。在 Finder 启动时检查原生应用图标、应用和网址的启动顺序，以及三个 CLI 的终端登录按钮。

## 2026-11-27 复查范围

在 Windows 上运行的 WebKit 模拟检查覆盖了亮色宽窗和暗色最小窗口、工作台各业务入口、Command+K、应用目录、用量中心各页、Agent Chat / Work 与四个音乐入口。JSON 备份、CSV、iCal、Markdown 和 JSON-LD 导出均核对了实际下载内容。另行验证了中文 PDF 正文提取与画布渲染，以及 Windows 随包推理组件的 CPU 推理。WebKit 检查使用模拟 IPC。

后续回归用 Windows 上的 WebKit 通过 HTTP Range 播放和拖动三份由兼容解码器生成的 WAV，覆盖 Vorbis、立体声 Opus 和 5.1 声道 Opus。应用图标模块通过两种 macOS Rust 目标的独立类型检查。

当前源码已配置语音授权和嵌套代码签名。Mac 原生安装包、Apple Silicon / Intel 实机启动、硬件 Metal、系统权限弹窗、真实服务账号和 Apple 公证仍待验证。
