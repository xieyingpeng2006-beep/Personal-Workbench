# LX 第二阶段：插件执行系统

日期：2026-10-12。执行基线为前端 325 项、Rust 194 项（另 6 个按需专项）。

## 本次授权与验收边界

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
