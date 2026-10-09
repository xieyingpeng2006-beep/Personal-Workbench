# P4 系统集成与体验优化

## P4.1 托盘与全局媒体键（2026-10-09，已实现，待人工验收）

用户批准方案并明确要求按配置、托盘、媒体键、前端桥接、回归测试的顺序实施。
实施前检查点为 `4d06af5`，其父提交 `690380b` 已包含 P3 验收与日志收尾。
根目录交接文档的备份在工作区 `.codex-checkpoints/p4-1/`，位于 Git 仓库外。

### 实现与契约

- Cargo 在既有 `protocol-asset` 上追加 Tauri `tray-icon`，桌面依赖 `tauri-plugin-global-shortcut = "2"`，lockfile 当前解析为 2.4.0。无需 npm 快捷键插件；注册只在 Rust 进行，未扩大前端 capabilities。
- `tauri.conf.json` 显式设置主窗口 `label: main`；保留 CSP、空 asset scope、V9 和构建 hook。
- `system_integration.rs` 持有托盘图标/菜单。右键提供显示/隐藏窗口、播放/暂停（加载时为取消加载）、上一首、下一首、退出应用；左键显示并取消最小化、聚焦。
- 主窗口 CloseRequested 在托盘就绪时 prevent_close + hide，保留 WebView/音频；普通最小化维持原行为。托盘失败时保留默认关闭退出并报告失败，避免不可找回窗口。显式退出设置退出标志、解除快捷键并 app.exit，不重新隐藏。
- 三个无修饰媒体键为 MediaPlayPause、MediaTrackNext、MediaTrackPrevious，仅处理 Pressed。各键独立注册，冲突逐项报告，保留其余控制；初始化失败不会使应用崩溃。退出解除本应用注册的快捷键。
- 托盘/媒体键共用带 session/sequence 的 `system-player-control` 事件，限制目标为 main，前端只调用现有单例的 toggle/prev/next。
- `SystemControls` 在监听就绪后连接，通过 player.sub 发送实际播放/加载/队列状态。初始握手期间的变化会补发；时间进度不产生重复同步 IPC。Rust 按 session/version 丢弃过期状态和旧断开，前端丢弃旧会话/重复事件。
- 跨 StrictMode/HMR 使用全局串行 IPC 队列与唯一桥接 owner，旧连接/清理不会越过新连接。旧模块 dispose 仅处理其自身 owner。桥接不创建、不销毁 Audio，不负责播放 URL/歌词，也不更改播放器代际/意图/取消逻辑。
- 原生菜单更新和控制事件发出统一在事件循环线程执行，防止跨线程菜单锁等待或事件乱序。IPC 仅允许 main 窗口更新桥接。

### 验证结果

- 保留 155 项前端/79 项 Rust，新增 16 项前端和 10 项 Rust：最新为前端 17 文件/171 项、Rust 89 项，全通过。
- `npm run build`、`cargo test --offline --locked`、`cargo clippy --offline --locked --all-targets -- -D warnings`、`cargo build --offline --locked` 全通过。既有 MSVC linker_messages 提示仍存在，没有通过屏蔽警告绕过检查。
- `npm run tauri dev` 已启动并保留。真实 WebView2 确认系统桥接 connected、监听就绪；现有单 Audio 加载临时静音 WAV Blob，readyState=4、无媒体错误。测试结束只清理自己的会话队列/Blob，未修改曲库、账号或业务数据库。
- `scripts/system-dev-smoke.mjs prepare/read/cleanup` 是可复用的原生验证辅助脚本，需要空队列/无 src，使用本次进程临时 localhost CDP 端口 19223；端口参数不写配置。脚本不模拟原生按键成功，不将 IPC 测试替代系统输入。
- Computer Use 不支持 XF86AudioPlay/MediaPlayPause 输入；关闭按钮自动点击报告 coordinate input geometry is unavailable，后续窗口布局发生变化，已停止自动输入。未将关闭隐藏、托盘点击、后台实体媒体键、退出解除注册记为原生验证通过。
- 本轮实现尚未提交，未生成安装包。以下人工验收完成前不将 P4.1 标为验收通过。

### 人工验收

1. 播放本地曲目并 seek 后点击窗口右上角关闭：窗口隐藏、音乐继续；左键托盘恢复，进度连续。
2. 右键托盘检查显示/隐藏、播放/暂停、上一首/下一首、退出；从最小化状态恢复时应显示、取消最小化并聚焦。
3. 前端暂停/恢复时托盘文字同步；从托盘暂停/恢复时前端同步，恢复不重新解析或重置进度；空队列播放项禁用。
4. 切换其他程序或隐藏/最小化工作台，用实体媒体键切换播放/暂停和上下首；一次按键只执行一次，音源队列保持隔离。
5. 加载中点击取消加载，迟到网络结果不得续播；不可播曲目显示原错误，托盘不得误报正在播放。
6. 开关播放器、切页及开发 HMR 后不重复控制、不出现第二个 Audio；HMR 仍按 P3 契约停止旧 Audio、只保留纯队列，不自动续播。
7. 从托盘退出后进程消失、音频停止；重新启动仍能注册媒体键。亮/暗主题均可验收，原生托盘菜单外观由系统管理。
