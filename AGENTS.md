# AGENTS.md

> 本文件是给 AI 编码代理（Codex、Claude Code 等）在本仓库协作时的操作指南。
> 项目：**个人工作台**（`workbench-tauri`）—— Tauri v2 + React 19 + TypeScript + Rust 桌面应用。

> **2026-10-06 交接状态：P0/P1 已完成且用户验证通过；P2 已获用户确认并实施。先阅读根目录 PROJECT_SUMMARY.md 了解当前模块职责和验证记录。**

## 一、常用命令

以下命令从 `WORKBENCH_ROOT\workbench-tauri` 执行（工作区根目录没有 package.json）；Cargo 命令从 src-tauri 执行。

```bash
# 前端热更新开发（仅 Vite，无桌面窗口）
npm run dev

# 桌面应用开发（窗口 + 后端热编译）
npm run tauri dev

# 前端构建（tsc 类型检查 + vite 打包 → dist/）
npm run build

# 正式发布入口（前端构建门禁 + Windows NSIS）
npm run release

# 直接打包也经过相同前端门禁
npm run tauri build

# 前端回归测试
npm test

# 单独编译 Rust（快速验证后端改动，不打包）
cd src-tauri && cargo build
```

> **发布门禁已建立**：`beforeBuildCommand` 为 `npm run build`，构建失败必须停止。release 与直接 tauri build 均由 hook 构建一次前端，禁止清空 hook 或用旧 dist 兜底。

## 二、架构速览

```
src/（React 前端）
├── App.tsx          # 根布局与业务状态组合、视图分派、主题/锁屏/任务计划
├── App.css          # 全部样式（单文件，较大）
├── hooks/useAppState.ts   # 全局状态 + SQLite 读写统一封装
├── components/views/      # 8 个视图（今日/日程/待办/资金/任务计划/复盘/Agent/设置）
├── components/            # Modal / PetOverlay(桌宠) / MusicPlayer / LockScreen / SearchPalette
└── lib/                   # types / constants / db(SQLite) / tools(Agent工具) / lunar / player(音乐) / apps ...

src-tauri/（Rust 后端）
├── src/lib.rs       # 应用组合、插件/状态与 IPC 注册
├── src/deepseek.rs  # DeepSeek AI（流式对话/余额/密钥存储）
├── src/music.rs     # 音乐源聚合（网易云/酷狗 搜索/播放/歌词/账号 cookie）
├── src/persistence.rs # 复用 SQL 插件连接池的真实事务 execute_transaction
├── src/requests.rs  # 按窗口 + 请求 ID 取消网络任务
├── src/sse.rs       # 字节级 SSE 解码与流式 completion 累积
├── src/files.rs     # 文件 IPC、默认任务路径、原子写入/可选读取
├── src/snapshot.rs # 快照命令、有效日期、保留 7 份轮换
├── src/launcher.rs # 应用启动和开始菜单快捷方式
├── src/migrations.rs # V1–V8 SQL 与迁移列表
└── tauri.conf.json / capabilities/default.json / Cargo.toml
```

**数据流**：前端 `useAppState` → `invoke()` IPC → Rust 命令 → SQLite / DeepSeek / 音乐源 HTTP。

**前端异步基础**：`lib/requests.ts` 负责请求代际和 IPC 取消，`lib/agentStream.ts` 负责 Agent 事件隔离/监听生命周期，`lib/dataActions.ts` 保证清空完成后刷新；测试位于 `tests/`，配置为 `vitest.config.ts`。

**音乐引擎**：`lib/player.ts` 是全局单例（HTMLAudio 常驻，切页/关面板不断播），UI 通过订阅刷新。

## 三、关键约定

1. **数据持久化**：业务数据走 SQLite（表结构在 `migrations.rs` 的 `MIGRATION` SQL）；轻量偏好走 `localStorage`（`wb_*` 前缀）。
2. **密钥/账号**：DeepSeek Key 存 `{app_config_dir}/deepseek.key`；音乐 cookie 存 `{app_config_dir}/music.cookie`（JSON `{netease,kugou}`）。**不要硬编码**。
3. **新增 Agent 工具**：在 `lib/tools.ts` 定义 + `AgentView.tsx` 接入；后端逻辑在 `deepseek.rs`。
4. **新增音乐源**：在 `music.rs` 加 `xxx_search/play/lyric` 并注册命令，前端 `MusicPlayer.tsx` 加 tab 和 `Song.source` 分支。
5. **IPC 命令注册**：Rust 端 `#[tauri::command]` 函数需在 `lib.rs` 的 `invoke_handler` 里显式列出。
6. **金融配色**：遵循中国习惯——**涨红跌绿**（`FinanceView` 相关样式）。
7. **前端 TS 严格模式**：未使用变量/类型会报错（`noUnusedLocals`），改完记得 `npm run build` 跑类型检查。

## 四、踩坑记录（务必注意）

- **`contain: paint` 会破坏 `position:fixed`**：曾导致桌宠浮层完全不可见。`.card` 上不要加 `contain:paint`；浮宠用 `createPortal(document.body)` 挂载规避。
- **`scrollIntoView` 会连带滚动整页**：容器内定位当前项请用 `container.scrollTop = el.offsetTop - N`，别用 `scrollIntoView({block})`。
- **CSS 有重复块**：`App.css` 里 `mp-*`（音乐播放器）样式因历史脚本存在重复块（规则一致）。改样式时注意可能有多处同名规则，按文件顺序后者生效。
- **`lnk` crate API**：`ShellLink::open(path, lnk::encoding::WINDOWS_1252)` 是**两个参数**；取目标用 `link.link_target()`（没有 `local_base_path()`/`arguments()` 方法）。
- **`reqwest` `.form()`**：元组必须全 `String`（`("br", "320000".to_string())`），不能混 `&str`。
- **`app.path()`**：需要 `use tauri::Manager;` 才能调用。
- **音乐直链**：网易云 outer url 会重定向到 `http`（WebView 混合内容拦截），需在 Rust 跟随重定向并转 `https`；酷狗免费直链极不稳定，前端 `player.ts` 已做「酷狗失败→网易云同名回退」。

## 五、WebView2 相关

- 透明 WebM（VP9 + AlphaMode）素材在 `public/whale/anim/`（61 个文件，约 29MB，是打包体积主因）。
- 音乐内嵌 iframe 需要 `csp: null`（当前已配置，勿收紧，否则网易云外链/音频会挂）。
- 本地音频当前走 V9 曲库索引和受控 asset 协议，详见第十六节；旧会话 Blob adapter 只作兼容，不作为持久化导入。

## 六、完成改动的检查清单

1. `npm run build` 通过（含 TS 类型检查）。
2. 若改后端：`cd src-tauri && cargo build` 通过。
3. 交付安装包使用 `npm run release`，hook 强制前端构建成功再打包。
4. 涉及界面布局时，检查亮/暗主题都正常（`.cal-day.sel`、`.mp-*` 等大量用 `var(--accent)` 主题变量）。


## 七、P0/P1 后必须保持的契约

1. **保存成功的含义**：useAppState 的业务变更返回 Promise；调用方必须 await。SQLite 成功后才提交 React 状态/缓存、提示成功、关闭 Modal 或清空输入。数据库未就绪不得静默成功；串行队列和 stateRef 防止连续操作丢失。
2. **真实事务**：批量覆盖、追加导入、设置和清空使用 db.ts 收集参数化语句，再调用 persistence.rs 的 execute_transaction。它复用 `sqlite:workbench.db` 的 DbInstances pool，全部 SQL 在一个 transaction 连接执行。独立插件 execute 的 BEGIN/COMMIT 不能保证同连接，禁止替换成此做法。
3. **失败导入保留原数据**：先纯解析/收集，后一次提交；失败不提交 UI 或缓存，不显示导入成功。Settings 导入/清空 busy guard 必须保留。
4. **清空后刷新**：await clearData 成功后才 reload；失败不刷新。清空过程中/刷新前阻止写入，保留 initialized/meta/设置，避免空库被当新用户播种；预算 0 是有效值。
5. **请求 ID 与取消**：网络操作用 RequestScope；每个逻辑任务及其 IPC 子请求独立 ID。后端 `(window label, requestId)` 隔离；chat_stream 要求 ID，所有 Agent delta/done/error 都携带 requestId。取消先失效前端代际，再发后端 cancel_request。
6. **Agent 生命周期**：监听器注册完才能启动流；每个面板独立 controller。停止/卸载清理监听及未完成工具上下文，防止迟到事件、重复 done/error、迟到 IPC 拒绝污染新请求；工具 await 前后检查当前任务。取消不会回滚已经提交或进行中的业务写入。
7. **播放器单例**：只使用 player.ts 导出的全局 player。切歌取消旧 URL/回退/歌词，每次 await 后过滤过期结果；晚到的 play 错误也要按播放尝试过滤。MusicPlayer 搜索/歌单请求独立取消；关闭面板只清理 UI 请求，当前音乐继续播放。
8. **SSE 解码**：先缓冲字节形成完整 UTF-8 行/事件，支持 CRLF、多行 data 和尾段；禁止逐 chunk lossy 解码。无效 JSON/服务错误/非法工具片段及未见 [DONE] 的提前 EOF 必须失败。
9. **文件操作**：仅 NotFound 可视为未配置；目录/权限/读取/JSON 解析错误传播。写入通过 files.rs 同目录临时文件原子替换，失败保留旧文件并清理临时文件。损坏 cookie 不能当空配置覆盖；读改写保持 Mutex。app_config_dir 出错不得回退 cwd。
10. **快照**：有效真实日期 YYYY-MM-DD；只轮换符合命名的普通快照文件，保留最近 7 份；遍历/删除错误可见。任意路径 read_file/write_file 与 Windows 启动器的权限边界仍未重新设计，不能宣称已经加固。

## 八、验证基线与工具注意事项

- P0 最终前端 25 / Rust 2 项；P1 扩展后前端 **35 项（7 文件）**、Rust **10 项**均通过；npm run build、cargo build、严格 Clippy 已通过。详细覆盖见 PROJECT_SUMMARY.md。
- 修改相关代码后运行 `npm test`、`npm run build`；后端依次运行 `cargo test --offline --locked`、`cargo clippy --offline --locked --all-targets -- -D warnings`、`cargo build --offline --locked`。offline 需缓存依赖，缺失时说明并恢复依赖；保留两个 lockfiles。
- Cargo 检查顺序执行，避免并发争用构建锁。MSVC 的 linker_messages 可能输出“正在创建库 …dll.lib 和对象 …dll.exp”；严格 Clippy 已通过，不要以全局屏蔽警告代替修复，也不要宣称构建完全无 warning。
- 前端测试模拟 IPC/Audio/DOM，Rust 有真实内存 SQLite/本地文件测试；尚无真实账号网络端到端验证。迁移前安装包不是 P0/P1 发布包，后续交付必须重新构建。
- npm 曾遇 ECONNRESET，重试恢复；不要为此随意改依赖或删除锁文件。中文脚本显式 UTF-8；Python 不在 PATH，可用 Codex bundled Python（具体路径见 PROJECT_SUMMARY.md）。
- 子 Agent 审计结果由主模型结合调用方核验，不将猜测当缺陷。不得发送密钥、cookie、.env、个人数据库或备份给外部模型。

## 九、P2 实施后的模块与验证约定

- P2 已获用户确认并实施，具体交接见 PROJECT_SUMMARY.md 第 5 节；不再重复请求该方案的实施确认。
- 后端 snapshot/launcher/migrations/files 按职责拆分。lib.rs 保留组合与全部 IPC 注册，迁移版本/描述/SQL/顺序及 IPC 名称保持原样。
- 前端 useNavigation、useApps、useReminders、useAppDialogs 管理各自职责；Sidebar、AppsManagerDialog、AppDialogs 负责呈现。应用列表只由一份 useApps 管理；弹窗保存继续 await。
- MusicPlayer 位于 App 稳定根层，禁止按 view 加 key 重挂载或创建第二个 PlayerEngine。切页/关面板保留当前音频及位置。
- 提醒卸载清理 interval，权限 await 后检查当前 effect 是否仍有效；快捷键监听清理且使用最新导航回调。
- 新增 12 项前端回归，当前前端 11 文件/47 项、Rust 10 项；旧 35/10 基线全部保留。发布失败验证调用真实 npm/Tauri CLI，在隔离临时目录模拟前端失败与旧 dist。
- 统一入口 `npm run release` → tauri build → beforeBuildCommand 的 npm run build；无需再在 release 前重复构建。直接 tauri build 同样经过门禁，前端失败禁止继续打包。
- 本轮未生成新安装包，未做真实账号端到端或原生 WebView2 人工视觉验收；DOM 测试覆盖亮/暗主题切换和播放器稳定性。交付实际安装包需另行执行发布入口并验证产物。


## 十、播放器网络与渲染优化约定

- music.rs 复用 OnceLock 内的 Client；禁止每个接口重新 build 客户端。酷狗单接口 2 秒、总网络解析 5 秒（包含 JSON body），超时丢弃 Future，保留跨源回退。
- player.ts 同曲正在加载时复用同一 Promise；已加载同曲不重设 src/位置。重播/单曲循环需走明确 restart 路径。
- 直链内存缓存 TTL 60 秒、上限 64，播放失败/媒体错误失效；cookie 保存成功后必须 invalidateUrls（在组件 mounted 检查之前），避免卸载后保存成功却仍保留旧账号缓存。失败保存不清空当前有效缓存。
- toggle 暂停恢复不进行直链/歌词网络请求，缓存过期不影响现有缓冲恢复；保留取消及过期结果过滤。
- usePlayerValue 使用基础值/稳定引用 selector；禁止返回每次新建的对象给 useSyncExternalStore。Progress/Lyrics/Queue/Controls 各自订阅，避免 timeupdate 重绘整个 MusicPlayer。
- 删除非当前队列项不得重启音频；队列变更通过引擎操作并通知订阅。
- 当前前端 61 项（保留原 47 项），Rust 13 项（保留原 10 项）。总预算与 DOM Profiler 验证不等于真实网络出声时延；安装包仍需 npm run release 重新生成。

## 十一、P3 设计状态（2026-10-07）

- 用户决定暂停酷狗 VIP/高级 API 逆向；保持友好失败提示、预算与网易云回退，旧签名处 TODO 不表示已支持高级 API。
- P3 方案见 docs/P3_PLAN.md，用户已批准；阶段一适配层/兼容层已实施，必须等待用户人工验收确认才进入阶段二 V9、原子曲库导入与受控 asset 协议，阶段三同样须上一阶段确认。
- 拟统一 TrackRef / Track / PlaybackResource 与音乐源能力接口；player 保留唯一 Audio，曲库只持久化路径/元数据，不持久化 Blob 或签名 URL。
- 2026-10-07 重新验证 npm test（61）、npm run build、cargo test（13）、严格 Clippy 与 cargo build 均通过；MSVC 链接器提示仍存在。
- 阶段一新增 lib/music 适配层及后端 music/{http,account,netease,kugou}；music.rs 保留 IPC 兼容包装。直链缓存只在 MusicService，PlayerEngine 只合并整个媒体启动任务，不创建新 Audio；显示歌曲可使用 displaySong，队列身份仍用 song。
- 阶段一当前前端 72 项/13 文件、Rust 13 项全通过，前后端构建与严格 Clippy 通过。npm run tauri dev 已启动正常，窗口供用户人工验收。V9、asset 权限和持久化 UI 尚未实施；本地仍为会话 Blob。

## 十二、播放器生命周期修复（已获用户真实环境验收确认）

- 阶段一修复前检查点 `0c00889`，修复提交 `9e91ff2`；用户已确认真实环境验收通过并批准恢复阶段一。阶段二/三仍须逐阶段人工确认后开始。
- playerOwner 的全局 Symbol 所有权与 HMR dispose 必须保留；新的引擎创建前销毁旧 owner，迟到旧销毁不能删除新 owner。普通面板关闭/切页不得 dispose。
- 切歌使媒体代际失效、解绑事件、pause、移除 src、load 释放资源，再绑定当前歌曲身份/代际/src；销毁还要取消请求、账号订阅和 UI 订阅。
- ended 必须验证真实 ended 和用户播放意图，不可仅检查 paused（自然结束也为 true）；用户暂停立即撤销续播，旧回调与销毁后的迟到 Promise 不可恢复播放。
- 生命周期修复时前端 85 项（保留全部原 72 项）、Rust 13 项及构建/严格 Clippy 通过，真实 Edge Audio 开发服务器测试三轮通过；用户现已确认真实环境验收通过。恢复阶段一后的最新基线见第十三节。

## 十三、P3 阶段一恢复与响应处理（2026-10-07）

- 本轮用户批准统一契约、网易云响应处理、前端兼容/回归与开发模式验收。已实施，等待本轮人工验收，不得直接进入阶段二 V9/asset 或阶段三。
- MusicSourceAdapter 明确 clearAccount；accountStatus(ctx?) 过滤迟到结果，账号代际按平台区分。save/clear 是不可假取消的落盘提交，失败不失效旧缓存/状态，成功后的失效不依赖 UI mounted。
- 网易云 response.rs 先验证 HTTP/API 状态和必要字段，再映射 DTO。正常空搜索/无歌词/空歌单与账号、权限、服务、网络/超时、格式异常严格区分；禁止缺失 ID 默认 0、异常歌词或歌单当空成功。
- 保留 IPC 的 Result<T, String>，新增 `[kind] 文案` 分类前缀，前端显示去除前缀；新增 service/invalid_response。兼容原 endpoint、共享 Client、独立请求 ID 和取消。明确不可用的账号资源可尝试原 public outer 回退，其余错误不吞掉；拒绝错误页并保留 HTTPS 处理。
- 搜索/歌词/歌单/直链失败均过滤账号提交前的旧结果；旧失败不启动新账号下的回退。UI 成功保存清理旧搜索与网易云歌单，取消不显示失败。player.ts 仅补歌词取消错误过滤，第十二节生命周期规则全部保持。
- 原前端 85/Rust 13 项与断言保留，新增 20/10 项；当前前端 14 文件/105 项、Rust 23 项。npm test、npm run build、Cargo 顺序 test/clippy/build（offline/locked、严格 Clippy）全通过，既有 MSVC 提示仍存在。
- npm run tauri dev 已启动供人工验收；启动/进程响应不等于真实账号在线出声、歌词或原生亮暗视觉已验收。详情见根目录 PROJECT_SUMMARY.md 7.3 与 docs/P3_PLAN.md。本轮未生成安装包。

## 十四、账号有效性修复（2026-10-08，待人工复验）

- set_music_cookie 保留 IPC 名称/参数并改为 async。网易云先格式/关键 Token 检查，再用候选凭证调用轻量账号接口，含 body 总预算 5 秒；验证成功后才 Mutex 读改写及原子替换。网络等待不持有写入锁，失败旧文件/缓存/输入保持，不记录凭证或原始响应。
- 酷狗暂无可靠账号验证实现，新非空保存明确拒绝；不将格式或 tracking token 当成登录，不继续高级 API 逆向。已有配置保留，clear 不联网；read_cookie 不得为酷狗裸值补 MUSIC_U。
- 空白 save 返回失败，clear 为独立操作；两平台输入独立，等待保留且防重复，失败保留表单与值并显示 alert/Toast，成功只清空本平台。Toast 挂 document.body，层级高于播放器，亮暗主题均覆盖。
- 保留 105/23（含 85/13）与原断言，新增 10/8，当前前端 115 项/Rust 31 项；完整测试、两端构建和严格 Clippy 通过，既有 MSVC 提示保留。Rust 真实本地 HTTP/文件测试不等于真实账号端到端。
- tauri dev 保持运行；原生自动操作因检测到用户输入已停止，未记为通过，待用户人工复验。阶段二/三仍未授权进入；交接见根目录 PROJECT_SUMMARY.md 7.4。本轮未提交或生成安装包。

## 十五、阶段二第一步：V9 与扫描骨架（2026-10-08）

- 用户已确认阶段一验收通过，提交 `af96d6b`；已批准阶段二方案并要求先实现 V9/library.rs 扫描骨架。上文阶段一待验收/阶段二未授权描述为历史，最新范围以本节为准。
- V9 `add_music_library` 只追加 music_library_root/music_local_track/music_library_membership 与两索引，保留 V1–V8。三表为空也属正常，不代表初始化失败；不得从现有会话 Blob 伪造持久化条目。
- library_scan_folder / library_cancel_scan 为新增只读扫描 IPC；参数 requestId，事件 library_scan_progress 的 payload 使用 request_id。返回 persisted=false，候选 metadata_pending=true；文件名/stat 不是完整音频标签，不是导入成功。
- 扫描后台执行，不跟随子链接/junction/reparse point，canonicalize 最终路径作 key。任何错误/取消不返回部分成功；协作取消可能等待 OS 调用结束。任务按窗口和请求隔离，4 个并行任务、200000 条目、50000 音频候选上限。
- 本轮未实现正式导入事务、UUID 合并、完整标签解析、dialog、asset 配置/授权或管理 UI；保持网络取消、音乐 IPC、单例/HMR 与发布门禁。后续原子导入继续复用 SQL 插件 pool，不以当前只读骨架冒充已完成。
- 保留前端 115/Rust 31 项；新增 Rust 17，当前 115/48。完整测试、两端构建、严格 Clippy 均通过，MSVC 既有提示保留。tauri dev 保持运行，实际数据库只读核验 V9 success=1/三表存在；人工 UI 验收待用户确认。本轮未提交或打包。详见 docs/P3_PLAN.md 与根目录 PROJECT_SUMMARY.md 7.5。

## 十六、阶段二核心：原子曲库导入、受控 asset 与 UI（2026-10-08，待人工验收）

- 第一阶段已验收，V9/只读骨架已提交为 f4e1e30。用户本轮明确授权继续完整事务导入、受控 asset 播放和管理 UI/音源队列隔离；此前暂停/只读限制为历史，按本节和 docs/P3_PLAN.md 最新状态续接。
- library_import_folder 先后台扫描/Lofty 标签解析暂存和 stat/规范路径复核，再复用 SQL 插件 pool 在一个真实 transaction 合并 V9 目录/曲目/映射和缺失状态。path_key UPSERT 保留 UUID/added_at，重叠目录共享曲目；失败/提交前取消整批回滚，不提交 UI。ScanTasks.begin_commit 串行封闭取消窗口，提交开始后拒绝假取消；保持窗口/requestId 隔离及任务上限。
- 新增 picker/list/import/remove_track/remove_root/resolve/lyric IPC；Rust 原生 dialog chooser 不给前端新增通用 fs/dialog 权限。管理 UI 要先监听带 request_id 的进度，再 await persisted=true 后刷新/提示；busy、读代际和卸载清理保持。移除目录保留曲目，移除曲目清理本地队列，均不删除硬盘文件。
- tauri protocol-asset + assetProtocol.enable=true/scope=[]，csp:null 保持；仅通过数据库 trackId 校验/授权单文件。自定义 asset handler 同时检查核心 scope 与窗口/曲目可撤销登记，支持 GET/HEAD/Range；不使用 forbid_file，不开全盘/目录通配。convert_file_src 会简化 Windows verbatim 路径，URL 比对仅兼容该确切表示，实际读取仍校验规范路径，删除撤销/同路径重导入可再次授权。
- 同名 .lrc/.LRC 写 lyric_path，以受限 IPC 读取（同目录同名普通文件，最多 1 MiB，UTF-8/BOM、UTF-16 BOM、GBK）。缺失/空歌词显示暂无歌词，读取/格式错误不能伪装成无歌词。继续过滤迟到歌词，使用容器 scrollTop，点击 0 秒歌词允许 seek。
- netease/kugou/local 独立队列按 TrackRef.source 分组，标签决定队列显示与清空/删除目标，当前歌曲标音源。保持单 Audio、全局 HMR owner、媒体代际和暂停意图；本地同曲/暂停恢复不重新解析或重置 seek。不要通过页签切换 dispose 或新增播放器。
- 保留原 115/48 测试并增加 14/18，当前前端 15 文件/129 项、Rust 66 项，完整 npm test/build、Cargo offline/locked 顺序 test/严格 Clippy/build 通过；既有 MSVC linker_messages 保留。覆盖真实 SQL 写入后的失败/取消回滚、磁盘 DB 重开、去重/重叠/失联恢复、歌词、asset Range/撤销与 UI 队列。
- scripts/library-dev-smoke.mjs 用临时 WAV/LRC 在真实 tauri dev WebView2 验证导入、去重、失败/提前取消保持、中文空格路径播放/seek、歌词高亮/无歌词、单 Audio 暂停恢复、真实队列标签/分侧清空、撤销/重授权。仅清理自身条目与文件，账号不改；临时 localhost CDP 用于测试，保留当前 npm run tauri dev 窗口；检测到用户播放后停止界面操作，不为移除调试参数而打断播放，调试参数不写入项目配置。用户人工验收仍待完成，未提交本轮改动或生成安装包；未增加目录监听/路径迁移/自建本地歌单。
