# 时弦 Hourchord

时弦（原「个人工作台」）是一款面向 Windows 的本地优先桌面应用，把日程、待办、记账、Markdown 任务计划和音乐放在同一个工作台里。Agent 可以协助查询和操作这些模块，也可以处理选定工作区中的文件。

## 下载与安装

**[下载 Windows x64 安装包](https://github.com/xieyingpeng2006-beep/Personal-Workbench/releases/latest)** · [历史版本与校验文件](https://github.com/xieyingpeng2006-beep/Personal-Workbench/releases)

此版本为 Windows x64，需要 Microsoft Edge WebView2 运行时。升级前可在设置中导出业务 JSON 备份。安装包未做代码签名，可在 Release 中核对 SHA-256。安装包包含本地推理运行时，模型权重由用户按需下载或导入。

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

公开源码采用 Tauri 2、React、TypeScript、Rust 和 SQLite。安装 Node.js、Rust、Windows C++ 构建工具和 WebView2 后，可在源码根目录运行下列命令。

    npm ci
    npm run tauri dev
    npm test
    npm run build
    npm run release -- --bundles nsis -- --locked

v0.1.1 安装包使用另行冻结的构建快照。当前公开源码和 GitHub 自动生成的源码归档与该安装包的构建输入存在版本差异。

## 许可与署名

娱乐为主，不商用。自有代码及自有素材采用 [PolyForm Noncommercial 1.0.0](LICENSE)。按条款可作非商业使用、引用、修改、优化与再分发，再分发时须保留相应声明。

鲸鱼娘的形象、动画与静帧适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。原型「溟月」由上善无形创作，女仆形象由 ZipZipPipe 设计，动作与移植来源为 [DSH 桌宠](https://github.com/PC2005-cloud/dsh-pet) 和 [跨平台移植项目](https://github.com/MerZlin/dsh-pet-indesktop)。详见 [素材署名](public/whale/anim/SOURCE.md)。

第三方代码、字体和素材继续适用各自的许可，见 [第三方声明](THIRD_PARTY_NOTICES.md)。安装包随附的本地推理运行时保留其上游许可。

