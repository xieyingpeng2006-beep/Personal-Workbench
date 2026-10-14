> 最新：兼容层与业务 IPC 已授权并实现，335前端/232 Rust，详见 [LX_COMPAT.md](LX_COMPAT.md)。本文后续的引擎准入/基础设施暂停描述均为历史记录。

# LX 第二阶段：插件执行系统

日期：2026-10-12。执行基线为前端 325 项、Rust 194 项（另 6 个按需专项）。

## 2026-10-13 续接：Supervisor、V15、HTTP Broker

用户已明确授权立即实施本节，覆盖下方历史“等待引擎准入验收后再实施”的暂停边界。
本轮从已提交的 `8da477cfb9ec5ce43b75f504720d99c748054c37`、325 前端/208 Rust 基线继续。
检查点 `.codex-checkpoints/lx-supervisor-20261013/` 保存完整且已验证的 Git bundle、HEAD、干净状态、父目录文档；SQLite 在线一致性备份 `workbench.db` 的 integrity_check 为 ok。该本地备份含真实用户数据，禁止上传或输出凭证。

### 代码与安全边界

- `job.rs`：以 CREATE_SUSPENDED 创建隐藏 Worker；设置 Job 成功并加入后才 ResumeThread。启动失败、限额失败、分配失败均关闭 Worker，不降级为无限制运行。每 Job 192 MiB 进程/总提交内存、10% 系统 CPU 硬上限、1 个活动进程，禁止子进程逃逸；全局最多 2 Worker，合计上限 384 MiB/20%。KILL_ON_JOB_CLOSE 与 TerminateJobObject 负责整个 Job，主 Tauri 进程从未加入插件 Job。
- `supervisor.rs`：每源最多一个任务，过载直接返回 worker_busy，零等待队列。专用监管和写管道线程均随 Worker 数量受限；不占用播放器的阻塞任务池。绝对期限覆盖启动、脚本和 HTTP；默认 IPC 5 秒，宿主 API 上限 15 秒。窗口销毁、应用退出、版本更新、请求取消和 Future 被丢弃均终止 Job；回收后才释放名额。不会无限重启异常插件。
- `protocol.rs`/`engine.rs`：新增内部 v2，保留 v1 准入契约。匿名 stdin/stdout 管道，STARTUPINFOEX 明确限制可继承句柄，无监听端口；环境仅 SystemRoot/WINDIR。单帧 2 MiB、脚本 1 MiB、结果 64 KiB；请求 UUID、事件状态和递增序号严格检查。stderr 不进入主日志，异常仅传固定码。QuickJS 堆 64 MiB/栈 512 KiB 继续有效。
- `migrations.rs`/`store.rs`：仅追加 V15 `lx_sources`、`lx_source_versions`。当前版本采用同源复合外键；版本保存 SHA-256、字节数和精确域名策略。脚本原子写入 app_data_dir/lx-sources 下的 hash.js，再事务提交版本和当前引用；旧版本保留。加载拒绝链接/reparse point、超限及哈希不匹配。失败更新不切换旧版本，迟到执行结果按当前版本拒绝。脚本文件不进入普通业务 JSON 备份。
- `broker.rs`：插件专用复用 Client，关闭系统代理、自动重定向、自动解压，不读取音乐账号。当前仅允许 HTTPS/443 的 GET UTF-8 文本；不开放任意方法、请求头、Cookie、Authorization、文件/上传或媒体流。每次执行最多 8 请求，每请求包括重定向和响应体总计 3 秒，最多 3 次跳转，响应最多 256 KiB。
- 域名由导入调用者明确提供，最多 16 个精确 ASCII/punycode 域名；默认空白名单。拒绝通配、后缀混淆、IP 字面量、userinfo、片段和非标准端口。每一跳复查策略。自定义 DNS resolver 拒绝所有私网/回环/链路本地/组播/保留地址以及混合回答，并把已检查的地址直接交给连接器，避免“检查后重新解析”。重定向不能扩大权限。

Job 提供故障和资源隔离，不是 Windows AppContainer/受限 Token 权限沙箱。本轮没有暴露原生加载器、Shell、磁盘或直接 socket 给 JS，但不能宣称能抵御 QuickJS 原生漏洞逃逸、操作系统故障或系统级资源耗尽。文件哈希用于完整性检查，不证明插件作者可信。

### 已接通的 IPC 与兼容范围

`lx_import_source({sourceId?, name, script, allowedDomains})` 和 `lx_list_sources()` 已注册。
导入只登记且默认 disabled，不自动运行；`lx_test_source({sourceId, requestId})` 是本小步显式诊断执行入口，接入已有 `cancel_request` 和窗口隔离。

本轮网络桥接为最小宿主能力 `await lx.request('https://获准域名/路径')`，返回文本 Promise；完整 LX 的 `on/send/inited`、回调式 request 选项、musicUrl action，以及 `lx_search`/`lx_get_play_url` 的播放业务映射尚待下一小步。不能将本轮基础设施标记为第三方 LX 脚本完整兼容。标准 LX 本身不保证具有搜索能力。

示例诊断脚本：`Promise.resolve('worker-ok')`；验证 SSRF 可使用 `lx.request('https://127.0.0.1/').catch(e=>e.message)`，预期 domain_forbidden。
原有四源 MusicService、player.ts、唯一 Audio、HMR owner、媒体代际、暂停意图和 UI 均未修改；本轮不增加完整音源管理页面。

### 本轮验证

- 前端 325 项和 TypeScript/Vite 构建已通过。
- 新增真实 Job 查询、原生 abort/内存耗尽/不协作挂起、禁止生成子进程，以及真实 Supervisor 执行/并发限制/窗口取消/Future Drop/故障后恢复。
- 新增真实 SQLite 更新中途失败回滚、重开、旧版本保留、哈希篡改、V14 数据保留与同源版本约束。
- 新增精确域名/IP/DNS 混合回答拒绝；本地真实 HTTP fixture 覆盖成功、逐跳跳转、内网跳转、循环、定长/分块超限、编码和超时。fixture 路由注入仅 cfg(test)，不进入生产二进制；公网 DNS 连接策略由独立拒绝测试覆盖。
- 原 V13 测试首次在删除已关闭的临时数据库时再次遇 Win32 32，迁移断言此前已通过；原日志 `rust-full-first.log` 保留，未弱化原有断言。
- 最终 `cargo test --offline --locked -- --test-threads=1`：202 库测试＋14 引擎准入＋4 Supervisor 集成＝220 项通过，原有断言保留；11 个 ignored 中 5 个为由驱动明确启动的原生故障 fixture，另 6 个是原按需专项。
- `cargo clippy --offline --locked --all-targets -- -D warnings`、`cargo build --offline --locked` 通过；既有 MSVC linker_messages 提示保持。本轮未做 Release 构建或生成安装包。
- `npm run tauri dev` 已启动并保留“个人工作台”窗口（PID 9916），本机临时 CDP 19227 不写入项目配置。原生 IPC 导入/列表/执行/SSRF拒绝/取消均通过，8 次 UI 探针最大 6ms；Audio/src/队列/暂停和位置保持。初始 readyState=0，不能代替真实在线出声验收。专项只创建自己的 disabled 记录并已清理，未操作账号、曲库或播放。
- 原生证据 `native-smoke.json`，V15 实库 success=1、integrity_check=ok、外键错误为0，17张旧表与备份逐行一致；临时注册/版本已清理，详见 `database-check.json`，开发启动及全量门禁日志在本轮检查点。

人工验收可在开发版播放本地/网易云歌曲，执行 `cargo test --offline --locked --test lx_supervisor -- --test-threads=1`，观察播放和 UI；该专项只创建临时 Worker，不变更真实账号或歌单。`scripts/lx-supervisor-native-smoke.mjs` 使用真实 IPC 临时登记一个 disabled 自建脚本，退出前清理该条注册/版本；哈希文件保留为无引用文件，避免误删共享内容。它不会启动或操纵用户音乐，不能把空闲观察冒充真实播放验收。

## 引擎准入时的授权与验收边界（历史记录）

用户已授权直接进入插件执行阶段，不重做官方通道修复或账号保存流程。
本次先完成引擎准入，交付验收后再继续 Supervisor 与 V15。

1. **代码检查点：已保存。** `.codex-checkpoints/lx-engine-admission-20261012/`，HEAD `0074fe75b5d604c46214e19cb7740cab2ab4ea51`，工作区原为干净状态，完整 Git bundle 已验证，父目录文档已备份。
2. **引擎准入：实现及自动门禁完成，待人工验收。** 锁定 rquickjs 0.14.0；真实 Windows 子进程运行 JS，Promise、死循环、内存/栈限制、超时终止和崩溃后父进程继续工作均通过；Debug/Release 均通过。
3. **等待用户验收引擎准入。** 本步不导入第三方脚本、不接公开插件 IPC、不新增 UI、不访问账号/个人数据库，不变更四源播放路径。
4. **Supervisor：验收后继续。** Windows Job Object、进程资源/CPU/数量限制、启动前限制、私有通信、取消/强杀/回收、版本与窗口隔离。
5. **V15：后续按序追加。** 迁移前另做 SQLite 一致性备份，建立插件注册与版本表，V1–V14 SQL 保持原样。截图旧 V14 已被账号迁移占用，不得复用。
6. 后续 LX 兼容层、受控网络、四个 IPC 与最小测试音源，继续按已确认方案分步完成；完整管理 UI 和聚合回退属于第三阶段。

## 引擎准入的范围

当前程序在启动 Tauri 之前识别内部 Worker 参数；只有该子进程分支创建 QuickJS Runtime。主进程不调用 JS、不初始化插件。
引擎准入协议仅用于受控测试：一次请求、一次执行、进程退出，不是可供用户启用的不可信插件运行时。
独立进程能隔离 abort/引擎崩溃；引擎中断、堆和栈限制不能替代后续 Job Object 和受控宿主桥接。
本阶段不能声称已实现完整安全沙箱，也不能把进程测试当作真实网易云在线出声验收。

保留全局唯一 Audio、HMR owner、播放代际与暂停意图。测试不修改真实账号、曲库、歌单和偏好。

## 验证记录

证据目录：`WORKBENCH_ROOT\.codex-checkpoints\lx-engine-admission-20261012\`。

| 检查 | 当前结果 |
| --- | --- |
| `npm test -- --maxWorkers=2` | 33 文件、325 项通过，原断言保留 |
| `npm run build` | TypeScript / Vite 通过 |
| `cargo test --offline --locked -- --test-threads=1` | 原 194 项 + 新 14 项通过；原 6 个按需专项及 1 个专用子进程故障入口标为 ignored |
| `cargo clippy --offline --locked --all-targets -- -D warnings` | 通过 |
| `cargo build --offline --locked` | 通过，既有 MSVC linker_messages 保留 |
| `cargo build --offline --locked --release --bin workbench-tauri` | 通过（7m50s），本次不生成安装包 |
| Release Worker 进程测试 | `WB_LX_ADMISSION_WORKER` 指向实际 Release exe，使用同一测试矩阵，14 项通过 |
| `scripts/lx-engine-browser-smoke.mjs` | 隔离 Edge 中 local / netease 两条真实 PlayerEngine + HTMLAudio 路径通过 |
| `scripts/lx-engine-native-readonly.mjs` | 原生 WebView2 可见且响应正常；运行14项进程故障测试期间13次只读探针，最大响应19ms，Audio/src/四源队列/暂停位置保持 |

新增进程测试使用真实程序的 `--internal-lx-worker-v1` 入口，父进程通过 stdin/stdout 长度帧通信；进程创建隐藏窗口，测试子进程清空环境并只保留必要的 Windows 项。
输入帧最多 2 MiB，结果文本最多 64 KiB；引擎堆 64 MiB、栈 512 KiB、单次测试执行 25–1000 ms。源码与 thrown 对象不写日志，非字符串结果不进行隐式转换。每个微任务前检查绝对截止时间，未完成 Promise 不会无限等待。
进程测试的父进程另有 8 秒外层门限，失败路径 Drop 强杀并 wait；显式强杀回收断言为 2 秒以内。以上是**准入测试设施**，不是待实现的生产 Supervisor。

14 项覆盖：Unicode/async Promise；无 Node/网络/Tauri/原生模块能力；同步死循环；Promise 内死循环；微任务风暴；不完成 Promise；大块 ArrayBuffer 超限；递归栈超限；异常/拒绝脱敏；结果限额/严格类型；畸形/超长/截断/版本错误帧；真实 JS 进程强杀；原生 abort；无法协作中断的原生挂起。abort/hang 注入仅存在于测试二进制，测试驱动会显式启动 ignored fixture；不是遗漏的故障测试。

浏览器专项在**已有音频播放中**执行真实 Worker 死循环、内存超限、强杀及原生 abort，断言同一 Audio/src/queue、零额外 loadstart、进度推进、UI 定时心跳与导航可点击；再验证暂停后 seek=3 秒和播放意图保持。测试音频为自建 WAV，网易云 IPC 为隔离模拟，不代表真实账号/CDN 出声通过。

`npm run tauri dev` 已启动并保留可见窗口，原生只读专项期间播放器初始为空闲（readyState=0），因此只记录原生响应和状态保持，不宣称真实本地/网易云原生出声已验收。复用既有p4-4-step1 WebView profile，临时CDP19227仅本进程绑定127.0.0.1，不写项目配置；未操作账号、队列、曲库或偏好。证据为`native-readonly.json`及日志。

首次默认并行 Rust 回归中，V13/V14 旧测试均在 `pool.close().await` 后的临时数据库删除遇 Win32 32 文件占用；数据库/迁移断言已完成。未改测试断言或迁移代码，串行完整复测通过，原日志在 `rust-full-first.log`。浏览器首轮 local 通过后，netease 轮的导航点击被上轮未收起的播放器遮挡；仅修正测试先点“收起播放器”的操作顺序，完整复测通过，首次日志在 `browser-smoke-first.log`。

## 人工验收与下一步

引擎准入已完成并保留原生开发窗口。用户可播放已有本地/网易云歌曲，在另一个 PowerShell 从 `src-tauri` 执行以下专项，观察播放和主界面是否持续正常：

```powershell
cargo test --offline --locked --test lx_engine_admission -- --test-threads=1
```

该命令只运行受控脚本及临时子进程，不导入音源或变更真实凭证。界面无新增插件入口是本小步的预期结果。
人工确认引擎准入后，继续 Supervisor/Job Object 与正式取消，再追加 V15；不提前将生产沙箱或完整 LX 插件兼容标记完成。
