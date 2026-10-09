# P3 音乐源适配层与本地曲库（阶段二已完成并验收通过）

最新状态（2026-10-09）：P3阶段二已完成并验收通过，用户提交80cda46。包含V9持久化曲库、原子导入、受控asset、本地播放/UI、歌词及在线补充、音源队列和搜索/HMR稳定性。收尾后前端155/Rust79、构建与严格Clippy通过，tauri dev继续运行。下方历史记录以本节最新验收结论为准。



## 阶段二验收收尾与开发参考：已完成并验收通过（2026-10-09）

- 用户明确确认“人工验收完全通过”：本地曲库/播放/seek/LRC、在线歌词匹配、不可播歌曲降级、音源队列与主搜索均已验收。阶段二正式关闭；此前“待复验/未授权/未提交”等描述是当时的历史状态，不应继续作为阻塞条件。
- 验收实现已由用户提交为 `80cda46`。本轮仅做日志和交接收尾：移除前端候选列表/缓存命中等临时console.debug；后端仍仅debug保留关联请求编号、方法/URL、脱敏Header、HTTP状态、最终域名及响应摘要（顶层code/歌曲code/地址是否存在/结果数量/歌词字符数），不再输出完整响应体、请求表单、歌词全文或签名音频地址。账号响应和凭证值仍不记录，release不启用此诊断模块。
- 保留可复用的 `scripts/library-dev-smoke.mjs` 和全部测试；该脚本不是临时残留，临时WAV/LRC目录和索引由其finally按自身路径/ID清理。本次检查未发现wb-library-native-/core-/scan-测试目录残留。系统TEMP的wb-library-capture.mjs、wb-library-light.png、wb-library-dark.png仍存在；本次按用户清理指令尝试精确删除时，再次被自动安全审批以“blocked by policy”拒绝，未换工具绕过。需用户自行处理这三个旧文件，项目测试、账号、数据库和检查点均保留。
- 收尾验证：原155项前端/78项Rust全部保留，新增1项响应日志摘要回归，最新前端16文件/155项、Rust79项；npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked全部通过，既有MSVC linker_messages提示保留。npm run tauri dev继续运行，应用进程响应正常。本轮收尾未提交、未生成安装包。

开发参考（后续更改必须保留）：

1. 网易云HTTP状态、顶层JSON code和data内歌曲code是三个层级。HTTP200/顶层200/歌曲404/url=null表示该版本未提供音频，不能当作成功、自动判定Cookie失效或保证无VIP标签可播。128000是标准音质请求，并不能解除服务端资源限制；仅明确无资源才尝试outer回退，失败保留原始原因，不缓存空URL。
2. 歌词服务拒绝与真实无歌词不同：本地LRC每次优先，只有明确none才在线匹配；远端405/429、权限或不可用对本地补充友好降级，后台冷却60秒、限制并发，保留手动重载且不绕过冷却。正常空结果缓存与服务冷却分别管理，网络/账号/格式/本地读取异常仍明确显示；取消和旧账号结果不写缓存或冷却，不牵连主搜索与音频。
3. 后加LRC不能只依赖旧数据库lyric_path。扫描和读取共用同目录同名匹配，兼容ASCII大小写和中文空格，拒绝歧义/越界/链接。读取兜底不写库，重扫通过事务更新路径并刷新当前歌词；失败/等待/服务降级保留旧歌词，暂停和seek不变。
4. SQLite插件execute可能使用不同池连接，多步导入必须在Rust复用DbPool::Sqlite的同一transaction内完成；先暂存再合并，提交前取消或失败全部回滚，提交封闭后不能假报取消。重复导入按path_key UPSERT保留UUID，目录重叠由映射表共享曲目。
5. asset仅授权已登记曲目的单文件，并同时核验核心scope及窗口/曲目的可撤销登记。Windows convertFileSrc可能去掉verbatim前缀，比较时只兼容该精确表示；不要开全盘通配，也不要用不可重新allow的forbid_file代替可撤销登记。
6. 搜索状态和播放状态分开维护，切音源不清另一源结果/队列；失败标明上次成功搜索。HMR只移交纯队列和索引，旧Audio/监听/请求须释放，新Audio不自动续播；面板关闭不销毁播放器。后台歌词与主搜索使用独立请求作用域和代际。
7. 排障日志保留状态摘要和脱敏信息，避免常驻打印完整候选、歌词、凭证及签名URL。真实账号网络/原生WebView验证与模拟测试分开记录；测试清理只针对自建临时文件/索引，删除被拒绝时明确报告，不能宣称已经清理。

## 网易云诊断、歌词降级与搜索/HMR 队列稳定性（2026-10-09，已验收；日志现状见收尾节）

- 用户批准后先提交工作区检查点 `82babb3`；仓库外 PROJECT_SUMMARY.md 和根 AGENTS.md 已备份到 `workbench-tauri/.git/codex-checkpoints/20261009-music-stability/`。本轮修复尚未提交，不生成安装包。
- 修改前真实请求：保存的网易云凭证已通过账号接口验证；选中 Live 版本实际 ID 3398250080（郁可唯/穆祉丞），直链 HTTP200、顶层 code200、歌曲 code404、url=null，降低码率或 GET/POST 均未改变。历史歌词 code405 未复现；不能把业务码当作 HTTP405，也不能承诺无 VIP 标签必可播放。
- 搜索/歌词/直链增加仅 debug 启用的关联编号日志：请求方法、URL、参数、有效 User-Agent/Referer 和脱敏 Header，响应 HTTP 状态、最终 URL 和原始 JSON；在响应分类前打印失败体。Cookie、Authorization、CSRF 值脱敏，不记录账号接口响应；outer 音频只记录响应元数据，不读取/输出完整音频。共享 Client、超时、搜索 POST 与歌词 GET 保持，未改变代理设置。
- 直链默认 br=128000，继续传递已保存 Cookie；401/301/302 为账号失效，405/429 为 upstream_rejected，空音频与歌曲404分别解释。仅明确无资源时保留原 public outer 回退，回退失败仍保留原始空地址/版本缺失原因，空地址不会进入播放器或 URL 缓存。
- 仅本地无 LRC 后的在线匹配将服务拒绝/权限/不可用降级为“暂无匹配歌词”，附友好提示并对后台匹配冷却60秒。手动按钮保留，绕过正向/空结果缓存但不绕过服务冷却；冷却期间仍先读本地 LRC。后台最多一个有效匹配任务，主搜索/在线歌词/播放请求独立；网络/超时/账号/格式/本地读取错误保留分类，失败/取消不缓存。成功网易云账号提交清理冷却，旧账号结果不得安装新冷却。刷新降级保留原歌词，不改 Audio、seek、暂停或队列。
- 网易云/酷狗分别保留搜索词、上次结果和错误，切标签/关开面板只取消在途请求，不清空已有结果；真实搜索失败显示错误并标明保留的上次关键词。成功账号提交仅清理对应平台搜索状态。HMR 通过全局 Symbol 交接纯队列数组、各源索引和当前源；旧 Audio/监听/请求仍销毁，新 Audio 暂停且无 src，必须用户点击才播放。仅 HMR 会话保留，不包含跨应用重启持久化或播放意图。
- 保留147/74基线，新增前端8/Rust4，当前前端16文件/155项、Rust78项；npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked 全通过。既有 MSVC linker_messages 提示保留。覆盖405降级/冷却/手动重试、本地优先、独立主搜索、并发取消/账号旧拒绝、切标签/开关面板/失败结果保留、HMR三源队列及单 Audio/不续播、码率/凭证传递、日志脱敏与服务错误分类。
- npm run tauri dev 已启动并保留。真实 WebView2 临时 WAV/LRC 验证导入/去重、失败与取消保持原库、asset Range/seek、本地歌词高亮、后加 LRC/UI重扫原位刷新、单 Audio 暂停恢复、队列标签/分侧清空、撤销/重新授权全部通过；只清理自建临时文件及索引。烟测无歌词断言等待在线匹配完成，避免把加载中误判为失败。
- 新后端实测搜索 Good Things 返回30条、歌词4098字符，日志确认 POST/GET、Cookie脱敏、br128000；指定Live曲目仍返回404/null并显示明确原因。随后用户开始操作播放器，只读确认在线队列30项、readyState=4、正在播放、70行歌词且无媒体错误；不再触发原生HMR或操作用户队列。HMR由单元回归验证，完整原生HMR场景因使用中保护跳过；听感和UI复验由用户完成。临时 localhost CDP 参数仅本次进程使用，未写入配置。V9、asset scope、账号文件保持原边界。

## 在线歌词匹配诊断与重试（2026-10-08）

- 实际曲库 Good Things / NINE PERCENT，时长299389ms，本地歌词none。真实开发窗口搜索返回HTTP200/code200，songCount=325、返回30个候选；唯一正确候选2106744532，时长299349ms（差40ms）。歌词请求code200，4098字符、134个时间标记。修改前只读检查当前播放器已有4098字符/134行且缓存存在，未复现先前失败；不能将此前问题断言为403、签名或缓存写失败。
- Rust仅debug模式println输出网易云搜索关键词、HTTP状态与原始响应体（包括403响应），歌词打印ID/code/字符数。不记录请求头、Cookie或账号响应。前端开发控制台记录搜索候选、元数据/匹配ID、缓存命中和persisted/memory/skipped写入结果。保持原HTTP/API错误分类及共享Client的User-Agent、Referer、配置Cookie传递。
- 自动查询先标题，失败/无歌词再标题＋歌手、清理标点及描述括号后的标题，去重且最多3个关键词；同一候选不重复请求歌词。放宽标题格式仍校验歌手/时长和唯一候选，保留Live/版本/翻唱/伴奏等括号内容，不误删版本信息。
- 歌词区新增重新加载歌词按钮：本地LRC仍优先，手动重试绕过正向及60秒空结果缓存；正在匹配时按钮禁用并显示进度文案，无结果附“暂无匹配歌词”提示。保持独立歌词RequestScope/代际，等待/失败保留旧文本，重试不改变Audio/src、seek、暂停意图或队列。stopMedia/迟到finally不污染新歌曲的加载状态。
- 保留原142/73，新增5项前端/1项Rust，当前16文件/147项前端、74项Rust；完整npm test/build、Cargo offline/locked顺序test/严格Clippy/build通过，既有MSVC提示保留。覆盖Good Things实测元数据、备用查询、版本/标点、正向/空缓存绕过、本地优先、真实按钮等待/高亮及播放不变、日志读取后的403/格式错误分类。
- 已重新启动npm run tauri dev并保留。新后端原始日志及原生MusicService force请求再次确认Good Things歌词可用；UI重试DOM回归通过，原生视觉/听感由用户人工复验。本轮未提交或生成安装包，不扩大asset权限或改动V9。

## 阶段二收尾：在线歌词补充与最终交接（2026-10-08）

- V9 目录/曲目/映射三表、后台元数据扫描、单事务原子导入、重复目录去重/稳定 UUID、失败与提交前取消回滚、曲库管理、受控单文件 asset 播放/seek 已完成；核心功能与本地 LRC 显示由用户确认。各音源队列隔离、唯一 Audio、HMR 所有权、媒体代际和暂停意图继续保持。
- MusicService 每次先请求 library_lyric，读取同目录 LRC；仅持久化本地歌曲且明确无 LRC 时，调用现有网易云搜索/歌词 IPC。标题规范化后严格匹配，歌手已知时必须匹配，时长已知时容差为 max(3 秒, 2%)；多个候选不猜测。无标签时支持“标题 - 歌手”文件名。真实空结果保持暂无歌词；本地读取错误和在线网络/账号错误保留分类，不当作空成功。
- 正向歌词缓存使用可重建 localStorage 键 wb_local_lyric_cache_v1，按 TrackRef/标题/歌手/时长区分，7 天 TTL、最多 64 项、单条 128000 字符、序列化总量最多 1000000 字符。空匹配仅内存缓存 60 秒；网络错误不缓存。损坏/配额/不可用存储不阻塞播放，本地后加 LRC 始终优先。成功网易云账号提交清理缓存，取消/账号代际防止旧结果写入。
- 不新增数据库迁移，不把在线匹配曲目加入队列，不改变本地音频源；复用现有歌词解析、高亮/容器滚动和 RequestScope。缓存为可丢弃数据，曲库业务持久化仍走 V9 SQLite。
- 保留原 134/73，新增 8 项前端边界回归，当前前端 **16 文件/142 项**、Rust **73 项**。npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked 全通过，既有 MSVC linker_messages 仍存在。覆盖本地优先/缓存跨实例、错歌/歧义/时长、空结果 TTL、权限/超时、不缓存失败、取消/账号旧结果、容量/过期/损坏存储。
- npm run tauri dev 已重新启动；真实 WebView2 通过只读请求验证一首登记曲目的网易云歌词获取（85 行）、正向缓存写入及新 MusicService 实例读取一致。不操作用户播放/队列或写入曲库，新增在线补充的 UI 人工复验仍由用户进行；本轮未生成安装包。
- 测试目录 wb-library-native-/core-/scan- 未发现残留。3 个临时文件 wb-library-capture.mjs、wb-library-light.png、wb-library-dark.png 的删除被自动安全策略拒绝（仅返回 blocked by policy），仍保留于系统 TEMP；未删除项目测试或用户文件。根目录 PROJECT_SUMMARY.md、根目录及项目 AGENTS.md 已同步记录。

## 本地歌词链路修复（2026-10-08，待重扫人工验收）

- 用户确认 LRC 在导入后生成；此前只读检查实际曲库 45 首均无 lyric_path。当时对应目录也无 LRC，原代码遇 NULL 直接返回 none，不能发现后加文件；请求链路 MusicService→local adapter→library_lyric 原本已注册，不属于缺 IPC/asset 403。
- 新增 library/lyrics.rs，扫描与读取共用 SiblingLyrics/validate_hint。同目录 LRC 扩展名与文件名主体按 ASCII 大小写不敏感匹配（中文/空格保留），规范路径和目录授权边界保持原样；多候选明确拒绝。只允许同目录同名普通文件，拒绝链接/junction、跨目录、非 LRC 和错误文件名。扫描复用每目录一次枚举建立索引，避免逐曲重遍历目录。
- library_lyric 直接 Rust 读取，空/空白路径与已失效提示路径可通过受限目录重新发现 LRC；读取不落盘，重新扫描继续通过既有单事务 UPSERT 写 lyric_path。不存在/已删除/空 LRC 仍返回 none；错误提示路径、权限、编码和超限保留错误。已有 1 MiB 读取上限/编码支持及 asset 配置保持。
- player 的歌词读取增加独立 RequestScope，初次加载与重扫刷新统一使用同一方法；更新时保留旧歌词，成功后替换，失败保留旧歌词并提示错误。仅清理先前歌词错误，不覆盖其他播放提示。媒体代际和歌词代际共同过滤过期结果；切歌、媒体停止和 HMR/dispose 取消歌词任务。
- importFolder 在最终 persisted=true 后触发 refreshLocalLyrics（不依赖面板仍挂载）；失败/取消不刷新。当前已加载持久化本地曲目更新歌词时不重设 src、不 seek、不调用 play/pause，不改变队列、唯一 Audio 或用户暂停意图；网易云/酷狗及旧 Blob 会话不触发本地刷新。
- 保留 129/66，新增前端 5/Rust 7，当前 **前端 15 文件/134 项、Rust 73 项**。npm test/build、cargo test --offline --locked、严格 Clippy、cargo build --offline --locked 均通过，MSVC 既有提示仍存在。新增 NULL/空路径后加 LRC、中文空格/混合大小写、失效/缺失路径、错误路径/多候选/junction、重扫 UUID 稳定与歌词写入/删除、等待保留/失败保留、迟到结果、切歌/销毁和暂停/seek 不变测试。
- scripts/library-dev-smoke.mjs 已补“先导入播放、后写 LRC、UI 重扫刷新”的临时文件场景。本轮启动 tauri dev 后检测到用户已操作播放器，空闲保护阻止脚本执行，没有重扫用户目录或打断播放；只读原生检查确认当前 source=local、readyState=4、歌词解析 3 行且高亮 1 行、数据库 lyric_path 尚为空，证明当前读取兜底链路已生效。完整重扫 UI 流程由用户人工验收；本轮保留当前开发窗口，临时 localhost CDP 参数仅进程内、不写入配置。
- 基于干净提交 0e03d03 修改；结束时观察到实现已被用户提交为 20f41f8，最新交接文档仍在工作区，未生成安装包，未增加迁移版本或放宽 asset scope。验收：当前本地歌曲→对应目录“重新扫描”→数据库/列表出现 LRC，当前歌词刷新；检查播放进度、暂停状态保持，缺失 LRC 继续优雅提示。

## 阶段二核心接通：持久化导入、播放与管理（2026-10-08，待人工验收）

- 沿用 V9 三表及现有 SQL 插件连接池，不增加迁移版本或另开业务数据库。`library_import_folder` 先后台扫描和内容识别/标签解析（Lofty），暂存标题、作者、专辑、时长、stat、同目录同名 `.lrc`/`.LRC` 路径，再校验文件未变更。
- `store.rs` 一次 `pool.begin()` 合并目录、曲目、映射，按 `path_key` UPSERT，重复/重叠目录保留曲目 UUID/added_at，安全更新元数据与扫描时间。目录映射重建、失联状态更新也在同一事务内；任何 SQL/进度/取消错误均回滚。原有条目不会因扫描失败被误删；成功重扫可标记 missing/unreadable，恢复后沿用原 UUID。
- `ScanTasks` 继续窗口/requestId 隔离，4 个任务及扫描数量上限保持。扫描/标签解析/合并期间取消则失败回滚；提交前在同一任务锁下封闭取消窗口，提交开始后明确提示“导入正在提交，请等待完成”，不把已提交结果伪装成取消。OS 文件调用仍为协作取消，不能承诺立即中断。
- 新增 IPC：`library_pick_folder/list/import_folder/remove_track/remove_root/resolve_playback/lyric`；保留原预览/cancel 和在线音乐 IPC。选择目录通过 Rust dialog 插件调用，无需向前端新增通用 dialog/fs 权限。进度事件 `library_import_progress` 携带 request_id/phase/completed/total，成功只以最终 persisted=true 为准。
- `protocol-asset` 启用，`assetProtocol={enable:true,scope:[]}`、csp:null 保留。resolve 仅接受数据库曲目 ID，核验规范路径/普通文件/可读性后对单文件 allow_file，并登记窗口+曲目授权；自定义 asset handler 同时检查核心 scope 和可撤销登记表，不开放目录/全盘通配，不使用无法重新 allow 的 forbid_file。
- asset handler 支持 GET/HEAD、单段 Range/206/416 与 MIME，Range 单次最多 1 MiB，原生媒体读取不经过整文件 Buffer IPC。删除曲目成功后撤销登记；相同路径重新导入可获得新授权。Windows 的 convert_file_src 使用简化路径（移除 verbatim 前缀），handler 仅匹配规范路径或该确切简化表示，文件访问和 scope 校验仍使用规范路径；真实 WebView2 发现的 403 已修复并补回归。
- 本地 adapter 对 UUID 条目调用 resolve/lyric，保留旧会话 Blob 桥接兼容。LRC 从已登记路径受限读取（最多 1 MiB，同目录同名普通文件），支持 UTF-8/BOM、UTF-16 BOM、GBK；缺少/删除/空歌词保留“暂无歌词”，读取/格式错误可见，迟到歌词受现有播放代际过滤。歌词高亮/容器滚动和点击 0 秒歌词跳转已验证。
- `LocalLibrary` 提供文件夹导入、包含子目录、进度/取消、重扫/移除目录、移除曲目、搜索、100 条分页和播放。busy guard、先监听后导入、读请求代际、await 落盘后刷新/提示与监听清理均保留。移除目录只移除目录/映射，曲目与硬盘文件保留；移除曲目只删除索引/映射并清理其本地队列。
- netease/kugou/local 队列按 TrackRef.source 独立维护，当前标签决定底部队列展示与清空/删除目标，标明“在线 · 网易云/酷狗”或“本地”；切标签不触发播放或清空另一侧。实际播放曲目也标示音源。保留唯一 player/Audio、HMR 所有权、媒体代际、暂停意图、旧请求过滤、暂停恢复不联网及同曲不重置 seek。
- 保留全部前端 115/Rust 48 项，新增前端 14/Rust 18 项，当前 **前端 15 文件/129 项、Rust 66 项**。`npm test`、`npm run build`、`cargo test --offline --locked`、`cargo clippy --offline --locked --all-targets -- -D warnings`、`cargo build --offline --locked` 全通过。真实 SQLite 测试覆盖写入后的 SQL 失败/取消整库回滚、去重/更新、目录重叠、失联恢复及磁盘数据库关闭重开；保留既有 MSVC linker_messages 提示。
- `scripts/library-dev-smoke.mjs` 在 localhost CDP 的真实 tauri dev WebView2 中，以独有临时中文/空格 WAV/LRC 验证导入、重复 UUID、损坏音频/提前取消保持原库、原生播放/seek、歌词高亮/无歌词、单 Audio 暂停恢复、真实标签队列/清空，以及删除撤销和同路径重授权。测试仅清理其自建目录/数据库条目，不修改账号；临时调试端口用于验证，调试参数仅用于本次开发进程、不写入项目配置；保留当前 `npm run tauri dev` 窗口。
- 自动验证不等于用户听感/完整操作验收；原生目录选择器操作与更多真实音频格式仍请人工验证，候选扩展名不承诺所有编码均能解析/解码。未新增目录监听、迁移路径或自建本地歌单，也未打包或提交本轮改动。

人工验收路径：侧栏“音乐播放器”→“打开播放器”→“本地曲库”→“导入文件夹”。检查重新启动后的索引、重复/重叠目录导入、播放/seek、同名 LRC 高亮、网易云/本地切换与分侧清空、取消/失败旧列表保持、移除后文件仍在，以及亮暗主题。

## 阶段二第一步：V9 与只读扫描骨架（2026-10-08）

- migrations.rs 仅追加 V9 `add_music_library` 和三表/两索引，V1–V8 原 SQL、描述和顺序不变。目录/曲目 path_key 唯一，映射复合主键与外键级联；时间使用 Unix 毫秒，时长/歌词路径可空，availability 约束 available/missing/unreadable。
- library.rs 注册 `library_scan_folder`、`library_cancel_scan`，不改变旧音乐 IPC 或 player。scan.rs 在阻塞工作线程枚举普通音频候选，支持递归/非递归、中文/空格路径、大小写扩展名、文件大小/mtime 和稳定排序。path_key 使用 OS canonicalize 最终路径，未盲目小写化；不跟随子目录链接或 Windows junction/reparse point。
- 本步只预览，不分配曲目 UUID、不修改三表、不授权 asset。标题为文件名回退值；每个候选明确 `metadata_pending:true`，结果明确 `persisted:false`；扩展名候选不等于音频内容有效或 WebView 可解码。
- 扫描结果在内存暂存；目录/文件访问失败、进度发送失败、取消、超过数量上限均返回错误，不返回部分成功。上限为 200000 个目录条目、50000 个音频候选、4 个并行任务；取消为协作式，正在执行的 OS 文件调用完成后检查标志，不能承诺中断阻塞系统调用。
- tasks.rs 独立按窗口+requestId 管理协作取消、提前取消、重复 ID、任务清理与完成竞态。worker 持有 registration，避免 await 被丢弃后旧 worker 仍执行却允许复用 ID；保留原网络 Requests 的行为。正式导入的数据库提交/取消边界将另行实现，预览完成不等于事务提交。
- IPC 参数：scan `{path:绝对目录路径, recursive:boolean, requestId:string}`，cancel `{requestId:string}`。进度通过目标窗口事件 `library_scan_progress` 发送 `{request_id, progress}`；UI 后续必须过滤 request_id、清理监听并 await 最终结果，不能把进度事件当作导入成功。
- 保留前端 115/Rust 31 项，新增 Rust 17 项（迁移 4、扫描 8、任务管理 5）。npm test（115）、npm run build、cargo test --offline --locked（48）、严格 Clippy、cargo build --offline --locked 全通过；保留既有 MSVC linker_messages 提示。
- npm run tauri dev 已启动，Vite 1420、个人工作台窗口响应正常。仅只读查询实际应用数据库的迁移记录/表名，确认 V9 success=1 且三表存在；不输出业务记录。原生界面兼容由用户人工验收，本步没有新增管理界面，不能验收尚未实现的完整本地导入/播放。
- 本步未改 tauri.conf.json、Cargo features/依赖或 capabilities；受控 asset 配置、撤销/重授权与 Range/seek 按已批准方案在后续实现。未提交本轮改动或生成安装包。

## 阶段一恢复与响应处理补齐（2026-10-07）

- 基于干净提交 `9e91ff2` 实施；不重复创建适配层，不改播放器所有权、HMR dispose、媒体代际与续播规则，不实施 V9/dialog/asset 或阶段三。
- MusicSourceAdapter 明确 `clearAccount()`；保存/清除为不可假取消的落盘提交。`accountStatus(ctx?)` 可过滤取消结果；服务按平台过滤账号提交前的迟到读取，失败提交不失效旧状态。
- 保留旧 Song/IPC；`resolvePlayback(track, ctx)` 接收 Track，以 ref 作为身份、其余字段作为显示元数据。这里明确采用阶段一现有兼容签名，而非再增加元数据查询。
- MusicService 给搜索、歌词、歌单及直链失败路径补齐账号代际检查；旧账号直链拒绝不再启动新账号下的回退。保存成功后仍使唯一 URL 缓存失效；UI 卸载不妨碍提交与失效，已缓冲音频继续播放。
- `music/netease/response.rs` 集中校验 HTTP 状态、服务 code、必要字段和播放 URL；保留既有 endpoint、请求取消和共享 Client。错误仍通过兼容的 `Result<T, String>` 返回，采用 `[kind] 文案`；前端解析分类并去除显示前缀，旧无前缀错误仍兼容。
- 正常空搜索仅接受空 songs 数组或 songCount=0 且无 songs；无歌词接受空 LRC 或明确 nolyric/uncollected。真实空歌单/歌曲列表正常返回；缺字段、类型错误、服务失败不可伪装为空。账号 profile=null 与缺失/损坏 profile 分开处理。
- 歌曲 ID 必须有效，不生成 0；兼容旧 artists/album/duration 与现代 ar/al/dt。在线播放 URL 验证 HTTP(S) 并转 HTTPS；outer 音频拒绝 HTTP 错误、HTML/JSON 错误页和未解析的原地址。账号播放仅明确不可用时尝试原 public outer 回退，网络/服务/格式/账号错误不再静默吞掉；不依据空 URL 猜测 VIP 权限。
- 账号提交成功后清理旧搜索结果与网易云歌单请求/列表；取消不显示失败。player.ts 仅补充歌词取消不报错的判断，生命周期实现保持。
- 原前端 85 项/Rust 13 项及断言保留；新增前端 20 项（MusicService 15、播放器 UI 5），新增 Rust 10 项（响应边界 9、真实本地 HTTP/JSON 处理 1）。当前为前端 14 文件/105 项、Rust 23 项。
- `npm test`、`npm run build`、`cargo test --offline --locked`、`cargo clippy --offline --locked --all-targets -- -D warnings`、`cargo build --offline --locked` 均通过；既有 MSVC linker_messages 提示仍存在。
- `npm run tauri dev` 已启动，Vite 1420 与 debug/workbench-tauri.exe 正常运行；仅确认启动与窗口进程响应，真实网易云账号/音源听感及原生亮暗视觉待用户人工验收。本轮未生成安装包，未进入阶段二。

本轮人工验收重点：网易云已知歌曲搜索/播放与歌词、时长/封面/作者；无结果搜索与无歌词歌曲；账号保存/清除及我的歌单；失败文案和失败输入保留；重复点同曲、暂停恢复、切页/关面板、亮暗主题。Cookie 仅显示已配置，不等于登录/会员权限已验证。

## 阶段一实施记录

### 账号凭证有效性修复（2026-10-08，待用户人工复验）

- 用户批准先验证再保存。网易云支持裸 MUSIC_U/完整 Cookie，候选格式校验后调用既有轻量账号接口验证用户 ID；含 body 读取总预算 5 秒，失败不写 music.cookie、不失效旧缓存。只有成功验证后才 Mutex 读改写并原子替换；清除不联网，空白保存不等于清除。
- 酷狗当前没有可靠账号验证实现，新非空保存明确拒绝；格式成立不等于验证通过，不继续 VIP/高级 API 逆向。已有配置保留，清除可用，酷狗裸值不再补成 MUSIC_U。
- 两平台输入独立；验证等待不清空且防重复提交，失败保留输入/表单并显示错误与 Toast，成功只清空本平台。Toast portal 到 document.body，层级 400 高于播放器 300；账号失败不影响播放器所有权/当前有效音频。
- 保留 105/23 项（含原 85/13）并增加 10 项前端/8 项 Rust，当前前端 14 文件/115 项、Rust 31 项全部通过；前后端构建与严格 Clippy 通过。Rust 临时文件+本地 HTTP 服务覆盖失效账号、乱码、超时、503、损坏 JSON、成功提交与旧文件不变；前端覆盖错误输入、等待期、两平台隔离、空保存及亮暗 Toast。
- npm run tauri dev 保持运行供人工复验。原生自动点击遇到用户正在操作的检测后停止，未完成原生表单自动验收；真实账号验证与 UI 复验由用户完成。阶段二/三继续等待阶段一确认。

- 前端新增 lib/music 的 types、bridge、context、errors、service 与 netease/kugou/local 适配器；网易云搜索、直链、歌词、账号及歌单均通过适配层调用原 IPC。duration_ms 正确转换为 durationMs；cookie 状态只显示已配置。
- MusicService 接管唯一的直链缓存、解析任务合并、账号失效和准确跨源匹配。PlayerEngine 保留 Audio、媒体事件和整个播放启动任务合并（包含 audio.play）；这是媒体启动合并，不是第二份直链缓存。
- RequestScope 增加随取消失效的 AbortSignal；上下文只在前端传递，IPC 仍使用独立 requestId。写入账号不作假取消，成功后缓存失效及取消旧播放器任务不依赖组件是否仍挂载。
- MusicPlayer 接入搜索、账号、歌单适配层；账号保存有并发 guard，初始账号读取按平台代际过滤。回退显示实际歌曲元数据，队列保留原请求；暂停恢复、切页与分区订阅保留。
- 后端 music.rs 保留七个音乐 IPC 兼容命令，拆出 music/http.rs、account.rs、netease.rs、kugou.rs。原连接池、账号原子文件存储、酷狗 2/5 秒预算及取消保持。
- 本地 adapter 此阶段仅桥接原会话 Blob 播放，声明索引搜索/歌词尚不支持；未添加 V9、dialog 或 asset 权限，待阶段二实施。
- 保留原 61 项前端测试与 13 项 Rust 测试；酷狗缓存测试改用歌名/作者匹配的候选，歌词 Profiler 测试等待独立歌词结果后采样，原断言保留。新增 11 项 MusicService 契约测试，合计前端 13 文件/72 项。
- npm test（72 项）、npm run build、cargo test --offline --locked（13 项）、严格 Clippy、cargo build --offline --locked 已通过；既有 MSVC linker_messages 提示仍存在。
- 已执行 npm run tauri dev：Vite 1420 启动，target/debug/workbench-tauri.exe 运行，窗口“个人工作台”响应正常。运行中的开发会话保留供用户验收；启动验证不等同于真实账号在线功能已人工通过。

### 人工验收与下一步门槛

1. 网易云搜索已知可播放歌曲，选择播放；确认歌词、时长、封面与作者显示正常。
2. 同曲连续点击；暂停后恢复；切换业务页/关闭播放器面板，确认不断播、不重新加载恢复位置。
3. 自己的网易云 cookie 保存/清除：成功显示“已配置/未配置”，正常拉取歌单；失败保留输入，不关闭表单。
4. 酷狗失败保留友好提示；有准确匹配时提示网易云回退，无法匹配时不播放搜索第一条。
5. 人工确认阶段一后再实施阶段二 V9、原子索引导入与受控 asset 协议；阶段三 UI 需阶段二确认。无需重新批准总体方案。

提交前回归：npm test（61 项）、npm run build、cargo test --offline --locked（13 项）、严格 Clippy 与 cargo build --offline --locked 全部通过；仍有既有 MSVC 链接器提示。工作区根目录 PROJECT_SUMMARY.md 与 AGENTS.md 已保存，但处于本 Git 仓库之外；本提案与项目 AGENTS.md 随代码提交。

## 当前事实与范围

### 播放器生命周期紧急修复（历史记录，现已获用户人工验收确认）

以下为当时的修复和待验收记录；用户在恢复 P3 的本轮指令中已确认真实环境验收通过，当前状态以上方恢复记录为准。下列生命周期契约继续有效。

- 修复前阶段一代码已提交为 `0c00889`，可作为回退检查点。P3 阶段二/三继续暂停。
- 原因：模块级 player 在 HMR 重执行时创建新 Audio，旧实例缺少销毁；原 ended 只检查 loading，旧监听没有 TrackRef/代际和暂停意图隔离。
- `playerOwner.ts` 使用 globalThis 的 Symbol 所有权槽；创建新引擎前先 dispose 旧 owner。PlayerEngine 构造器改为 private，经 create() 取得所有权。import.meta.hot.dispose 释放旧 owner，迟到的旧 dispose 不删除新 owner。
- dispose 幂等：请求失效、移除全部媒体监听、pause、removeAttribute('src')、load() 释放媒体、解除账号订阅和 UI 订阅；已销毁引擎不能再播放或切歌，迟到 play 成功会再次停止旧媒体。
- 每次加载新曲先停止和释放旧媒体，并递增 mediaGeneration；事件闭包绑定歌曲 key、代际、src/currentSrc。时间、错误、play/pause 与 ended 都过滤旧回调，同一曲和暂停恢复仍复用有效媒体。
- 自动续播要求当前歌曲身份、真实 audio.ended、用户播放意图、已成功开始播放及非加载状态；显式暂停立即撤销续播，自然结束时的 paused=true 不被误判为用户暂停。重复 ended 不重复推进，极短音频在 play Promise 未完成时自然结束也会正确收敛。
- UI 的 playing 在操作和媒体事件后从 audio.paused/ended 同步；迟到 play 事件不能推翻显式暂停。普通切页/关闭面板仍只清理 UI，不调用 dispose。
- 新增 playerLifecycle.test.ts 的 13 项回归：切歌立即释放、旧回调失效、暂停后 ended 不续播、自然结束一次推进、极短音频结束、外部暂停、迟到媒体事件、反复切歌监听计数、完整幂等销毁、迟到 URL/play、模块重执行替换及旧 owner 迟到释放。
- 原 72 项前端测试及断言保留；Audio 夹具补齐 removeAttribute/load/ended/error 真实语义，并在测试结束 dispose，避免全局所有权跨用例泄露。当前前端 14 文件/85 项与 Rust 13 项全部通过，npm run build、严格 Clippy、cargo build 通过。仍有既有 MSVC linker_messages 提示。
- 已运行 npm run tauri dev；另在该 Vite 开发服务器上用无头 Edge 的真实 HTMLAudio 和静音 WAV Blob 做三轮切歌/暂停/恢复、自然结束及模块重执行检查，替换后活跃 Audio 数为 1。该检查是原生浏览器媒体状态验证，不是 WebView2 真实网易云音源听感验收。
- 用户将完整关闭终端和开发窗口、重新 npm run tauri dev 后做最终人工验收；首次重启清除修复前未登记的旧孤儿 Audio。原始 bug 不应标记为已人工通过。
- 临时 Edge 配置目录的递归清理被自动审批检查拒绝（blocked by policy，无具体原因），保留 `%USERPROFILE%\AppData\Local\Temp\wb-player-smoke-zkgLyR`；不影响项目代码/测试。

- 用户实测 music_play_url 返回“酷狗直链解析失败或超时，建议换网易云源”。这表明现有接口没有在预算内给出可用直链，单凭此响应不能区分版权、签名、风控或网络原因。
- 停止投入酷狗 VIP/高级接口逆向。保留旧接口尽力解析、单接口 2 秒/总预算 5 秒、现有友好提示和网易云回退；旧签名处标记 TODO。
- 优先保证网易云搜索、播放、歌词、cookie 与歌单体验；不承诺无权限账号可播放 VIP 内容。
- 本地音乐当前使用浏览器 File.name 与会话内 Blob URL，重启丢失，不能直接把这些 URL 写入数据库。
- 当前回归基线为前端 61 项（包含原 47 项）、Rust 13 项（包含原 10 项）。保留播放器单例、取消与过期过滤、分区订阅、连接池、真实事务和发布门禁。

## 数据模型

统一歌曲引用采用判别联合：

```ts
type SourceId = "netease" | "kugou" | "local";
type TrackRef =
  | { source: "netease" | "kugou"; sourceTrackId: string }
  | { source: "local"; libraryTrackId: string };

interface Track {
  ref: TrackRef;
  title: string;
  artists: string[];
  album?: string;
  durationMs: number | null;
  coverUrl?: string;
  access: "unknown" | "public" | "account_required" | "unavailable";
}

interface PlaybackResource {
  requestedRef: TrackRef;
  resolvedTrack: Track;
  url: string;
  expiresAt?: number;
  notice?: string;
}
```

- 在线唯一标识是 source + sourceTrackId，本地使用独立 UUID，不能用文件名做 ID。
- requestedRef 与 resolvedTrack 分离：跨源回退的歌词、封面和来源使用实际歌曲，队列仍能识别原请求。上线适配器时先桥接旧 Song，逐步替换调用点。
- 播放 URL 是运行时资源。在线签名直链仍仅内存缓存；本地地址播放前根据数据库路径生成。cookie 继续保存在现有后端配置文件，不进入歌曲表或日志。
- access 表示已知访问要求，unknown 不等于保证可播；存在 cookie 不等于已验证登录或具有会员权限。

SQLite 仅追加 V9，保留 V1–V8 的 SQL、描述及顺序：

| 表 | 核心字段与约束 |
| --- | --- |
| music_library_root | id UUID 主键、canonical_path、path_key UNIQUE、recursive、enabled、created_at、last_scan_at |
| music_local_track | id UUID 主键、canonical_path、path_key UNIQUE、title、artists_json、album、duration_ms 可空、file_size、mtime、availability、added_at、last_seen_at、lyric_path 可空 |
| music_library_membership | root_id + track_id 联合主键、外键；支持目录重叠，单曲只索引一次 |

- 单文件导入允许 track 没有目录成员；目录移除仅解除成员关系，显式“从曲库移除”才删除索引，不删除硬盘文件。
- path_key 基于后端规范化路径与实际文件系统规则；覆盖 Windows 盘符、分隔符、大小写与符号链接，不盲目对全部路径小写化。
- 首版 availability 为 available / missing / unreadable；容器扩展名不保证 WebView 解码支持，真实播放错误单独显示。缺失文件保留条目便于重新定位。
- 同路径重复扫描保留 UUID；文件移动/改名首版通过用户“重新定位”保持 UUID，不对整库计算内容 hash 或猜测同名文件。
- 持久化范围先做曲库索引和目录。收藏、持久化队列、自动监听目录及自动下载不纳入首版；重启恢复曲库，不自动播放。

## 接口与职责

以下接口中的 SearchPage、LyricResult、AccountStatus 为规范化 DTO：分别包含 items/nextCursor，available/none/unsupported 与 LRC，unconfigured/configured/verified/expired/unsupported 状态。账号未经在线校验只能标为 configured。

```ts
interface RequestContext {
  operationId: string;
  signal: AbortSignal;
}
type Capability = "supported" | "best_effort" | "unsupported";

interface MusicSourceAdapter {
  id: SourceId;
  capabilities: {
    search: Capability;
    playback: Capability;
    lyrics: Capability;
    account: Capability;
    playlists: Capability;
  };
  search(query: string, ctx: RequestContext): Promise<SearchPage>;
  resolvePlayback(track: Track, ctx: RequestContext): Promise<PlaybackResource>;
  lyrics(ref: TrackRef, ctx: RequestContext): Promise<LyricResult>;
  accountStatus(ctx?: RequestContext): Promise<AccountStatus>;
  saveAccount(cookie: string): Promise<void>;
  clearAccount(): Promise<void>;
}
```

- 前端 `src/lib/music/types.ts` 定义模型；`adapters/netease.ts`、`kugou.ts`、`local.ts` 封装已有 IPC；`service.ts` 注册适配器并统一同曲合并、缓存、账号代际失效和回退策略。歌单操作通过可选能力子接口，unsupported 不请求网络。
- `player.ts` 保留唯一 Audio、队列、暂停/恢复、播放尝试过滤和媒体事件；移出平台分支与跨源搜索。迁移缓存/合并时只保留一份状态，避免引擎与 service 双重取消或双重缓存。
- RequestContext 是前端上下文，AbortSignal 不直接序列化进 IPC；桥接现有 RequestScope，为每个 IPC 子请求分配独立 request_id，保持窗口隔离和先失效再取消的顺序。
- 后端音乐模块按 netease/kugou/http/account 分职责拆分，现有 music_* IPC 保持兼容包装；本地库新增独立 library.rs 与其注册命令。后端不再重复实现一套跨源回退。
- 统一错误分类：upstream_rejected（远端拒绝/限流）、unsupported、unavailable、timeout、auth_required、cancelled、network、service、invalid_response、file_missing、permission、storage。service 和 invalid_response 是本轮新增的服务/格式分类；适配器内部保留原因，界面显示友好文案；取消不显示失败。账号落盘属于提交操作，取消/卸载不能假装回滚已成功写入，成功后始终使缓存失效。
- 网易云支持搜索/播放/歌词/账号/歌单；酷狗播放 best_effort，歌词与歌单首版 unsupported，cookie 仅表示已有配置能力；本地支持索引搜索/播放/同名 LRC，账号及在线歌单 unsupported。
- 酷狗回退只接受歌名、作者和版本信息足够匹配的候选。没有可靠匹配就显示原提示，不再无条件播放搜索第一条；成功时明确显示网易云实际来源。

## 本地曲库流程

1. 使用原生文件/目录选择器取得真实路径；允许用户取消选择。后端验证所选文件与目录，登记导入任务和请求 ID。
2. 后台扫描、增量读取元数据；没有标签使用文件名，未知时长为 null。进度携带任务 ID，组件卸载清理监听。避免主线程读取全量音频或生成 Base64。
3. 先暂存扫描结果，再复用 SQL 插件的现有 SQLite pool，在真实事务中合并索引。首版整个导入任务原子提交；大目录需要分批暂存时，正式库与失踪标记仍在最终事务一次提交。
4. 取消、扫描目录失败或数据库写入失败保持旧索引；仅完整成功的扫描更新 last_scan_at 并标记未出现的旧条目 missing。单文件缺失与整体扫描失败要区分。
5. `library_resolve_playback(track_id)` 仅解析已登记条目，校验文件存在/可读，按文件动态授权 asset scope，生成 WebView 可用 URL。原生 Audio 读取媒体，不经过整文件 Buffer IPC；验收 seek/Range、中文和空格路径。
6. 重启后恢复数据库索引并重新验证路径，运行时重建所需授权。移除文件索引后撤销对应运行时授权；保持当前已播放音频行为明确。

需要在获准实施后增加 dialog 插件与最小选择权限、Tauri protocol-asset feature / assetProtocol 配置。不能只调用 convertFileSrc 而漏配权限，不能开放全盘通配 scope；当前 csp:null 保留。

技术依据：Tauri 官方 [convertFileSrc 文档](https://v2.tauri.app/reference/javascript/api/namespacecore/#convertfilesrc) 要求启用 asset protocol 并设置文件 scope；[AppHandle 文档](https://docs.rs/tauri/latest/tauri/struct.AppHandle.html#method.asset_protocol_scope) 说明运行时 scope 依赖 protocol-asset feature。实施时按本项目锁定版本核验 API。

## 实施顺序与验收

1. 先适配层与网易云兼容桥接：保留现有 IPC 和 UI；验证能力声明、DTO 映射、取消、缓存账号失效、同曲合并、准确回退。
2. 再 V9 本地索引与导入：验证从 V8 升级不改旧业务数据、重启恢复、重复导入、同名不同路径、目录重叠、扫描取消/事务失败保留原库、移除索引不删除文件。
3. 最后本地播放和界面接入：验证文件缺失/权限错误、中文/空格路径、seek、歌词、副作用清理、切页/关面板不断播及高频进度不重绘整面板。
4. 每步相关测试通过；最终 npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked 全部通过。
5. 保留前端 61 / Rust 13 基线和发布失败阻断测试。原生 WebView 本地播放与真实网易云账号需单独人工验收，模拟测试不能替代。不给“所有音源均秒播/可播”的承诺。
