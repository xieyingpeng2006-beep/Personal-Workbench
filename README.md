# 时弦 Hourchord

时弦（原「个人工作台」）是一款支持 Windows 和 macOS 的本地优先桌面应用，把日程、待办、记账、Markdown 任务计划和音乐放在同一个工作台里。Agent 可以协助查询和操作这些模块，也可以处理选定工作区中的文件。

## 下载与安装

[Windows v0.2.0 预发布版](https://github.com/xieyingpeng2006-beep/Personal-Workbench/releases/tag/v0.2.0) 重点改进助手授权与撤销、账单导入、录音草稿、任务提醒及跨平台歌单。请先导出重要数据，并用对应版本的 SHA256SUMS.txt 核对安装包。此轮仅更新 Windows。

[桌面稳定版 v0.1.2](https://github.com/xieyingpeng2006-beep/Personal-Workbench/releases/tag/v0.1.2) 仍提供 Windows 和两种 Mac 安装包，也可查看 [Gitee 历史发行版](https://gitee.com/xie-ying-peng/personal-workbench/releases)。

| 平台 | 安装包 |
| --- | --- |
| Windows x64 预发布版 | `Hourchord_0.2.0_x64-setup.exe`，需要 Microsoft Edge WebView2 |
| Windows x64 稳定版 | `Hourchord_0.1.2_x64-setup.exe`，需要 Microsoft Edge WebView2 |
| macOS 14+ · Apple Silicon | `Hourchord_0.1.2_macos_arm64.dmg`，适用于 M 系列芯片 |
| macOS 14+ · Intel | `Hourchord_0.1.2_macos_x86_64.dmg`，适用于 Intel 芯片 |

Windows 安装包未使用 Authenticode 签名。macOS 安装包内的应用采用临时签名，尚未进行 Apple 公证。升级前可在设置中导出业务 JSON 备份。安装包包含本地推理运行时，模型权重按需下载或导入。

## 可以做什么

| 模块 | 功能 |
| --- | --- |
| 日程与任务 | 日历、待办看板、优先级、Markdown 任务计划与进度写回 |
| 账本与复盘 | 快速记账、收支明细、预算、周报和月报 |
| 音乐 | 本地曲库、歌词、队列、跨平台综合歌单及 Windows 媒体控制 |
| Agent | 本地和在线模型入口，查询账本、安排任务和日程、搜索并选择音乐。需要确认的操作可先查看预览，再确认或撤回 |
| Work | 选定本地工作区，读取允许访问的文件，预览和保存产物。保存失败后可以从产物卡另存 |
| 个性化 | 亮暗主题、应用启动器、桌宠和用量中心 |

## 从 Agent 开始

在本地助手中输入「本地助手帮助」，查看支持的指令。可以试试「昨天花了多少钱」「安排明天 09:30 到 11:00 的项目会」或「在酷狗搜《晴天》」。点歌时可以再说「换到 QQ 音乐」或「播放第二首」，并在确认卡上核对音源和曲目。

本地助手使用本地运行时和所选模型，模型、设备及设置会影响响应表现。网易云音乐、酷狗、QQ 音乐、在线 AI 和额度查询取决于网络、服务商和用户授权。部分音乐版本可能没有可播放音源。

## 数据与隐私

工作台业务数据保存在本机。用户自行选择工作区位置和导入文件。安装包仅提供程序及其资源，凭据、模型文件、账本和聊天记录由用户在本机自行管理。业务 JSON 备份覆盖工作台业务数据及相关设置。音乐曲库、聊天记录和凭据需单独管理。使用网络功能时，发送内容和适用条款取决于所选服务商。

## 源码与构建

公开源码采用 Tauri 2、React、TypeScript、Rust 和 SQLite。安装 Node.js 24 和 Rust。Windows 需要 C++ 构建工具和 WebView2。macOS 需要 Xcode 命令行工具，请使用与芯片架构一致的 Node.js 和 Rust。

    npm ci
    npm run tauri dev
    npm test
    npm run build
    npm run release -- --ci -- --locked

macOS 的构建与平台验收细节见 [macOS 适配说明](docs/MACOS.md)。

## 许可与署名

娱乐为主，不商用。自有代码及自有素材采用 [PolyForm Noncommercial 1.0.0](LICENSE)。按条款可作非商业使用、引用、修改、优化与再分发，再分发时须保留相应声明。

鲸鱼娘的形象、动画与静帧适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。原型「溟月」由上善无形创作，女仆形象由 ZipZipPipe 设计，动作与移植来源为 [DSH 桌宠](https://github.com/PC2005-cloud/dsh-pet) 和 [跨平台移植项目](https://github.com/MerZlin/dsh-pet-indesktop)。详见 [素材署名](public/whale/anim/SOURCE.md)。

第三方代码、字体和素材继续适用各自的许可，见 [第三方声明](THIRD_PARTY_NOTICES.md)。安装包随附的本地推理运行时保留其上游许可。

