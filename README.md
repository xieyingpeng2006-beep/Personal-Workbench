<p align="center">
  <img src="public/hourchord.png" width="88" height="88" alt="时弦标志">
</p>

<h1 align="center">时弦 Hourchord · 桌面版</h1>

<p align="center">把日程、待办、账本和音乐放在手边，用助手处理工作区里的文件。</p>

<p align="center">
  <a href="#download">Windows 与 macOS 下载</a> ·
  <a href="#preview">界面预览</a> ·
  <a href="#try">试用助手</a> ·
  <a href="#privacy">数据与备份</a> ·
  <a href="https://github.com/xieyingpeng2006-beep/Hourchord-Android">Android 版</a>
</p>

早上打开「今日」，先看会议和待办。工作时，按 Markdown 计划逐项勾选任务，把进度写回文件。晚上打开账本查看本周开销，或让助手按你授权的范围生成周报。时弦把这些记录保存在本机，桌面上还可以留一只会随操作变化的鲸鱼娘。

<a id="preview"></a>
## 界面预览

**示例场景 · 筹备一场夏日摄影展**

以下截图来自 Windows v0.2.0 的实际前端界面，在隔离浏览器中运行。日程、任务和账目均为模拟数据，未连接个人数据库或在线账号。点击图片可查看原图。

[![今日工作台，展示早间简报、摄影展日程和三件待办](docs/screenshots/today.png)](docs/screenshots/today.png)

早上打开「今日」，可以看到当天的 5 个日程和 3 件待办。切换到周视图查看布展前后的空档，再到看板核对海报和图注的进度。

| 一周时间安排 | 待办看板 |
| :---: | :---: |
| [![24 小时周视图，周三上午布展、下午校样](docs/screenshots/week.png)](docs/screenshots/week.png) | [![待办看板，按待办、进行中和已完成分列](docs/screenshots/board.png)](docs/screenshots/board.png) |

「资金」按分类汇总支出，显示本月预算用了多少。在助手里输入「安排明天下午三点开会」，可以先核对日期和时间，再确认或取消。

| 月度预算与支出 | 本地助手 · 日程确认卡 |
| :---: | :---: |
| [![资金页，本月支出分类和预算进度](docs/screenshots/finance.png)](docs/screenshots/finance.png) | [![本地助手识别会议安排，在写入前显示确认卡](docs/screenshots/assistant.png)](docs/screenshots/assistant.png) |

<a id="download"></a>
## 下载与安装

第一次使用，建议选 **v0.1.2 稳定版**。想试用新版助手权限、账单批量撤销、录音草稿恢复和跨平台歌单，可选 Windows v0.2.0 预发布版。

| 设备 | 下载安装包 | 版本说明与校验文件 |
| --- | --- | --- |
| Windows x64 | [稳定版 EXE](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/releases/download/v0.1.2/Hourchord_0.1.2_x64-setup.exe) | [v0.1.2](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/releases/tag/v0.1.2) |
| Windows x64 | [预发布版 EXE](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/releases/download/v0.2.0/Hourchord_0.2.0_x64-setup.exe) | [v0.2.0](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/releases/tag/v0.2.0) |
| macOS 14+ · Apple 芯片（M 系列） | [稳定版 DMG](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/releases/download/v0.1.2/Hourchord_0.1.2_macos_arm64.dmg) | [v0.1.2](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/releases/tag/v0.1.2) |
| macOS 14+ · Intel 芯片 | [稳定版 DMG](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/releases/download/v0.1.2/Hourchord_0.1.2_macos_x86_64.dmg) | [v0.1.2](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/releases/tag/v0.1.2) |

Windows 需要 Microsoft Edge WebView2。Windows 安装包尚未使用 Authenticode 签名，Mac 应用使用临时签名，尚未经过 Apple 公证。安装前请用对应发布页的 `SHA256SUMS.txt` 核对文件。升级前先备份，尤其是从稳定版试用 Windows 预发布版时。

[全部版本](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/releases) · [Gitee 历史发行版](https://gitee.com/xie-ying-peng/personal-workbench/releases)

## 在桌面上能做什么

| 使用场景 | 可以这样用 |
| --- | --- |
| 安排一天 | 在日历里看时间段，在待办看板按优先级处理任务。把有明确时间的会议和只需今天完成的事项分开管理。 |
| 推进项目 | 打开自己的 Markdown 任务计划，跟踪进度、勾选任务，把变更写回原文件。 |
| 记账与复盘 | 记录收支、查看分类和预算，按周或月回顾。Windows 预发布版还能按导入批次核对和撤销账单。 |
| 留下工作记录 | 用文字或录音记下会议要点。Windows 预发布版支持恢复录音草稿，重要录音请另存。 |
| 听音乐 | 从本地曲库或在线平台选歌，查看歌词、整理播放队列和综合歌单。Windows 支持系统媒体控制。 |
| 布置工作台 | 切换亮暗主题、整理常用应用快捷入口，让鲸鱼娘在桌面陪伴，或按自己的习惯调整显示。 |

<a id="try"></a>
## 试用助手

**Chat 适合查询和安排。** 打开本地助手，输入「本地助手帮助」查看当前可用的指令。可以先试一个查询，再创建一条测试记录。

| 想做的事 | 试着输入 |
| --- | --- |
| 查漏掉的任务 | 待办里有没有周报 |
| 安排一场会 | 安排明天下午三点开会 |
| 记一笔支出 | 午饭花了三十元 |
| 查看账本 | 本月支出明细 |
| 查看音乐队列 | 播放队列 |

**Work 适合处理文件。** 先选定一个工作区，再让助手读取允许访问的文件。例如，把一份示例会议纪要放进空目录，请它「把纪要里的决定、负责人和截止日期整理成表格」。在产物卡里检查内容并保存。编辑已有 Excel 文件时，可以先核对工作表、目标单元格和修改前后的值，再决定是否确认。

### 本地与在线模式

- **本地模型**　安装包包含推理运行时。需要模型推理时，在模型管理中下载或导入权重。速度和可用模型取决于设备配置。
- **在线模型**　按需设置服务商和凭据。发送前检查选中的文件、引用和允许共享的数据类别。网络请求和费用取决于所选服务。
- **音乐服务**　网易云音乐、酷狗和 QQ 音乐的账号、会员与曲目可用性由各平台决定。播放前可在确认卡核对音源与版本。

<a id="privacy"></a>
## 数据与备份

业务记录默认保存在本机。使用在线助手、联网搜索或在线音乐时，相关请求会发送给对应服务。需要测试文件处理能力时，建议先选择只含示例文件的工作区。

| 要保留的内容 | 升级或换机前的操作 |
| --- | --- |
| 工作台记录与相关设置 | 在设置中导出业务 JSON，核对导出范围，妥善保管备份。 |
| 录音原件、音乐文件、Markdown 计划 | 单独备份原始文件。业务 JSON 不包含录音原件。 |
| 聊天记录、账号凭据和模型文件 | 分别管理，勿依赖业务 JSON 完整迁移。 |

[Android 版](https://github.com/xieyingpeng2006-beep/Hourchord-Android) 适合随手记录和离线语音输入。两端独立保存数据，当前没有自动跨端同步。请勿将一端的备份直接导入另一端。

## 从源码构建

桌面版使用 Tauri 2、React、TypeScript、Rust 和 SQLite。准备 Node.js 24 与 Rust。Windows 还需要 C++ 构建工具和 WebView2，macOS 需要 Xcode 命令行工具以及与芯片架构匹配的 Node.js 和 Rust。

```sh
npm ci
npm run tauri dev
```

退出开发进程后，可按需运行测试、构建前端或生成安装包。

```sh
npm test
npm run build
npm run release -- --ci -- --locked
```

[macOS 构建与验收说明](docs/MACOS.md) · [反馈问题](https://github.com/xieyingpeng2006-beep/Hourchord-Desktop/issues)

反馈时请提供版本、操作系统、最短复现步骤和预期结果。请用示例数据替换真实记录，避免上传密钥、个人路径、完整日志或备份。

## 许可与署名

自有代码及自有素材采用 [PolyForm Noncommercial 1.0.0](LICENSE)。按条款可作非商业使用、引用、修改、优化与再分发，再分发时须保留相应声明。

鲸鱼娘的形象、动画与静帧适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。原型「溟月」由上善无形创作，女仆形象由 ZipZipPipe 设计，动作与移植来源为 [DSH 桌宠](https://github.com/PC2005-cloud/dsh-pet) 和 [跨平台移植项目](https://github.com/MerZlin/dsh-pet-indesktop)。详见 [素材署名](public/whale/anim/SOURCE.md)。

第三方代码、字体和素材继续适用各自的许可，见 [第三方声明](THIRD_PARTY_NOTICES.md)。安装包随附的本地推理运行时保留其上游许可。
