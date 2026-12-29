<p align="center">
  <img src="public/hourchord.png" width="88" height="88" alt="时弦标志">
</p>

<h1 align="center">时弦 Hourchord · 桌面版</h1>

<p align="center">在工作台安排一天，用 Agent 把纪要整理成表，打开音乐中心听一张跨平台歌单。</p>

<p align="center">
  <a href="#download">Windows 与 macOS 下载</a> ·
  <a href="#preview">界面预览</a> ·
  <a href="#agent">Windows Agent</a> ·
  <a href="#models">模型中心</a> ·
  <a href="#music">音乐中心</a> ·
  <a href="#privacy">数据与备份</a> ·
  <a href="https://github.com/xieyingpeng2006-beep/Hourchord-Android">Android 版</a>
</p>

早上打开「今日」，先看会议和待办。工作时，按 Markdown 计划逐项勾选任务，把进度写回文件。晚上打开账本查看本周开销，或让助手按你授权的范围生成周报。时弦把这些记录保存在本机，桌面上还可以留一只会随操作变化的鲸鱼娘。

<a id="preview"></a>
## 界面预览

**示例场景 · 筹备一场夏日摄影展**

本节截图来自 Windows v0.2.0 的实际前端界面，在隔离浏览器中运行。日程、任务和账目均为模拟数据，未连接个人数据库或在线账号。点击图片可查看原图。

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

[试用本机指令](#try) · [使用本地模型](#local-models)

## 在桌面上能做什么

| 使用场景 | 可以这样用 |
| --- | --- |
| 安排一天 | 在日历里看时间段，在待办看板按优先级处理任务。把有明确时间的会议和只需今天完成的事项分开管理。 |
| 推进项目 | 打开自己的 Markdown 任务计划，跟踪进度、勾选任务，把变更写回原文件。 |
| 记账与复盘 | 记录收支、查看分类和预算，按周或月回顾。Windows 预发布版还能按导入批次核对和撤销账单。 |
| 留下工作记录 | 用文字或录音记下会议要点。Windows 预发布版支持恢复录音草稿，重要录音请另存。 |
| 听音乐 | 从本地曲库或在线平台选歌，查看歌词、整理播放队列和综合歌单。Windows 支持系统媒体控制。 |
| 布置工作台 | 切换亮暗主题、整理常用应用快捷入口，让鲸鱼娘在桌面陪伴，或按自己的习惯调整显示。 |

<a id="agent"></a>
## Windows Agent · 从展览前言到开幕执行表

下面用 Windows v0.2.0 演示一次筹展。对话、任务进度、表格和模型状态均为模拟数据，界面没有连接真实账号。点击任意截图可以看原图。

### Work · 把会议纪要整理成可核对的文件

> 根据布展纪要，把周六开幕前的工作整理成一张表。每项写清时间、负责人和交付内容。再加一列验收标准，入口处要有两份签到表。

[![Work 左侧对话与三步计划，右侧预览含八个时间点的 Excel 开幕执行表](docs/screenshots/agent-work.png)](docs/screenshots/agent-work.png)

左边保留了两轮要求，下面列出核对纪要、编排分工和生成执行表三个步骤。右边能直接看到 Excel 的八个时间点。检查 **09:15** 这一行，就知道第二轮补充的「备齐两份」有没有落到签到任务里。

1. **选资料。** 切到 Work，选择只含本次资料的工作区，或附上要处理的文件。可以先让助手列出找到的文件，确认范围再继续。
2. **核对结果。** 在产物卡点「预览」查看表格或演示文稿。要改已有 Excel 时，先看工作表、目标单元格和修改前后的值，再决定是否确认。
3. **保留副本。** 用「另存为」保存一份给现场同事的执行表。下一次调整时，可以沿用原会话，说明要改哪一行、保留哪些内容。

Work 的 API 模式需要配置支持相应工具的在线模型。上图展示的是已生成文件的预览，选择工作区和保存文件是独立操作。

### Chat · 接着上次的内容写

入口展板只剩一行空间时，可以引用之前讨论过的展览前言，再要求「只补一句邀请观众的话」。输入框旁的 **@** 能查找已有的 Chat 或 Work 会话。发送前检查引用范围，需要留存的回复还可以存为日记。

[![Chat 引用会话面板，可查找先前的展览筹备对话和文件任务](docs/screenshots/reference.png)](docs/screenshots/reference.png)

### 助手能读什么，哪些内容能发给在线模型

在「设置 → Agent 助手权限与隐私」里，日程、待办、账本、长期记忆、简报、工作区文件等都有独立选项。比如只想在本机查预算，就保留对应的「本机读取」，关闭「远程共享」。个人资料的远程共享与当前供应商、模型绑定。切换时请检查授权对象，也可以一次撤销全部个人资料远程共享。

[![Windows 助手权限，日程、待办、财务和记忆等可分别选择本机读取与远程共享](docs/screenshots/permissions.png)](docs/screenshots/permissions.png)

<a id="models"></a>
## 模型中心 · 联网与本地

**联网模型**　到「用量中心 → 凭据管理」配置在线服务。回到 Agent，点输入框右下角的模型名称，选择服务商、搜索型号，按模型支持的档位调整思考强度。比如改一句展览前言和梳理整份会议纪要，可以分别选用不同的模型和档位。

| 选择联网模型 | 调节思考强度 | 切回本地模型 |
| :---: | :---: | :---: |
| [![从联网服务商目录搜索模型，或添加自定义型号](docs/screenshots/model-online.png)](docs/screenshots/model-online.png) | [![支持调节思考强度的在线模型，滑块选中最高档](docs/screenshots/model-thinking.png)](docs/screenshots/model-thinking.png) | [![Chat 切换本地型号，已选择 Qwen3.5-2B](docs/screenshots/model-switch.png)](docs/screenshots/model-switch.png) |

**用量中心**　下图使用模拟调用记录。想知道最近一个月的调用集中在哪几天，可以选「近 30 天」，再按服务商和模型筛选。柱形图区分输入与输出，右边按型号汇总，下面能查单次记录。支持导出 CSV。这里统计接口实际返回并记入本机的 Token，费用以服务商账单为准。

[![用量中心，30 天输入和输出 Token 分布、按型号统计及 CSV 导出](docs/screenshots/usage.png)](docs/screenshots/usage.png)

<a id="local-models"></a>
### 在 Windows 使用本地模型

Windows 安装包带有推理运行时，模型权重另行准备。在「设置 → 本地模型」下载或离线导入目录中的型号，也可用「添加自定义模型」选择兼容的 GGUF 文件。图中展示了已下载、可续传和未下载三种状态。

[![本地模型设置，选择型号、上下文和推理设备，查看续传与离线导入入口](docs/screenshots/model-local.png)](docs/screenshots/model-local.png)

下载完成后，进入 **Agent → Chat**，在模型来源中选「本地模型」，再选择已就绪的型号。本地上下文可选 2K、4K 或 8K，默认 4K。断网时可以用本地模型对话，联网搜索、按需 API 以及第三方在线服务仍需网络。

<a id="music"></a>
## 音乐中心 · 从选曲到开场

> 音乐截图来自隔离演示版，使用开发版平台图标和模拟曲目。公开安装包以通用音符、平台名称和配色区分来源。综合歌单保存曲目引用，在线播放取决于平台、地区和账号权限。

布展时可以边听边选，开门前再把播放器切到全屏。两张图是同一首虚构曲目《沿河慢慢走》，使用静音测试音轨、原创示例歌词和插画封面。

**普通播放**　上半屏同时显示黑胶唱片、专辑封面和当前歌词。下方保留曲库，可以搜索、收藏、调序，或把下一首插入播放队列。

[![普通播放，黑胶唱片、同步歌词、收藏标记与带专辑封面的曲库](docs/screenshots/music-player.png)](docs/screenshots/music-player.png)

**全屏播放**　点右上角「全屏」，在双栏、唱片和歌词之间切换。双栏把封面与同步歌词并排放大，点击歌词可跳到对应进度，按 Esc 返回。

[![全屏双栏模式，河岸插画唱片与逐行高亮歌词](docs/screenshots/music-full.png)](docs/screenshots/music-full.png)

**综合收藏**　在不同音源里点亮爱心，收藏的曲目会汇集到「我的歌单 → 综合 → 综合收藏」。看「来源」列就能认出平台，右侧实心爱心也跟着变色。第 1 至 4 首依次是 **本地酒红、网易云红、酷狗蓝、QQ 音乐绿**。

[![综合收藏，九张专辑封面和本地、网易云、酷狗、QQ 音乐四色收藏心形](docs/screenshots/music-favorites.png)](docs/screenshots/music-favorites.png)

| 按场景整理歌单 | 临时调整播放顺序 |
| :---: | :---: |
| [![我的歌单，封面下方用图标标明混合歌单的不同来源](docs/screenshots/music-playlists.png)](docs/screenshots/music-playlists.png) | [![播放队列，拖放调序、保存为综合歌单与重启后恢复进度](docs/screenshots/music-queue.png)](docs/screenshots/music-queue.png) |

左边的「我的歌单」按封面和来源区分不同场次。右边的播放队列可以拖动调序，把临时排好的顺序保存为综合歌单，还能选择重启后恢复队列与进度。

<a id="try"></a>
## 试用本机指令

**Chat 适合查询和安排。** 打开本地助手，输入「本地助手帮助」查看当前可用的指令。可以先试一个查询，再创建一条测试记录。

| 想做的事 | 试着输入 |
| --- | --- |
| 查漏掉的任务 | 待办里有没有周报 |
| 安排一场会 | 安排明天下午三点开会 |
| 记一笔支出 | 午饭花了三十元 |
| 查看账本 | 本月支出明细 |
| 查看音乐队列 | 播放队列 |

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
