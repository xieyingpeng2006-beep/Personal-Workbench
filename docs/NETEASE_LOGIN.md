# 网易云账号面板与官方 WebView 登录

本轮在用户批准后依次保存检查点、重构 React 面板、实现后端登录窗口，最后进行测试与原生验证。完成日期：2026-10-19。

## 使用方式

音乐 → 账号 → 打开官方登录窗口。在独立的 800×600 网易云窗口中完成登录。检测到 MUSIC_U 后先写入本机 SQLite，保存成功自动关闭窗口，面板显示绿色“登录会话已保存”；在线轻量验证独立进行，通过后显示“已登录”。网络验证暂不可用会保留凭证并显示“已保存/未验证”。

账号等级未由当前接口提供，因此不推断普通或 VIP。其他平台只作占位，点击提示“暂不支持”。手动 Cookie 输入保留密码式显示、保存、重新验证与清除。连线可关闭，窄屏隐藏；亮暗主题、减少动态和减少透明偏好适配。

## 实现边界

- MusicAccounts 为 Portal 弹层，包含平台节点、连接线、官方登录区、手动导入区；聚焦、Tab 循环与 Escape 关闭。
- useNeteaseLogin 订阅带 sessionId/sequence 的状态事件，并查询状态弥补事件丢失。成功提交统一失效地址和歌词缓存、旧搜索与歌单；保留唯一 Audio、队列及当前播放意图。
- 新 IPC：open_netease_login_webview、netease_login_status、cancel_netease_login，仅接受 main 窗口。
- WebviewWindowBuilder 加载 https://music.163.com/#/login，使用独立隐私会话，重复打开聚焦已有窗口。顶层导航限定官方 HTTPS 域名，禁止额外弹窗，未向远程页面开放主窗口能力。
- 每 800ms 在 spawn_blocking 工作线程调用 cookies_for_url，读取 HttpOnly/Secure Cookie，仅接受合法且无歧义的 MUSIC_U。单次读取 10 秒、总等待 5 分钟；不将 Cookie 经前端事件传递或输出到日志。
- 登录会话锁串行化取消、扫码提交及手动保存/清除。保存走现有 SQLite AccountTasks 流程，验证 revision/CAS 保持；过期会话不能覆盖新账号。成功后关闭窗口并发 saved 事件，失败发固定错误状态。

## 验证与证据

- 保留所有原测试；新增前端事件乱序/重复、等待/保存状态、取消、监听清理、占位及连线测试。
- 新增 Rust 官方窗口参数/导航、HttpOnly MUSIC_U 筛选、歧义/非法值拒绝及会话状态测试。
- `cargo run --offline --locked --example netease_login_smoke`：实际 WebView2 窗口与生产 login.rs；仅替换账号存储为内存 SQLite，不访问用户数据库。验证 800×600、HttpOnly 原生读取、保存后关闭、重复聚焦、隐私会话不继承旧 Cookie、取消、迟到取消、保存失败、手动提交覆盖及远程调用拒绝。
- 独立测试程序使用 Common Controls v6 manifest；此前 Windows 入口点错误已确认是测试程序缺少 TaskDialogIndirect 所需清单，并修复。测试运行时有无应用图标资源和 WebView2 退出时窗口类注销提示，不影响断言通过。
- `scripts/netease-login-browser-smoke.mjs` 用合成 IPC 数据验证亮暗主题、1440×900 / 800×600 / 390×720、等待/绿色状态，无横向溢出及 pageerror。窄屏/低高度允许面板内滚动。
- 既有 appIconLookup 测试在高负载时先观察到失败文字、后收到 finally 的 busy=false；改为等待该回调，保留原断言及全部场景。

检查点与日志：`WORKBENCH_ROOT\.codex-checkpoints\netease-login-20261018`。修改前 HEAD：e021214b295a31bd0ca68c8ea41f5e84e012be44；before.bundle 验证通过，原父目录交接文件已保存。

自动验证使用合成 Cookie，不代表真实网易云账号登录已验收。真实官方页面可用性、用户扫码及在线账号验证仍需开发版人工验收。本轮不生成安装包。

## 最终结果（2026-10-19）

- 前端全量 34 文件 / 324 项通过；最后提示细节修改后，账号相关 9 项复测通过，前端构建通过。
- Rust 全量 167 项通过，4 项既有显式 opt-in 测试默认忽略；严格 Clippy（all-targets、-D warnings）与 cargo build 均通过。保留既有 MSVC linker_messages 输出。
- 原生独立 smoke 全部断言通过；浏览器亮暗六组布局与等待/成功状态通过，无 pageerror。
- npm run tauri dev 已启动，主窗口 PID 18860、Responding=True。主窗口联调脚本检测到用户已经打开“音乐账号”面板而停止，未关闭或点击用户界面，未进行真实用户 Cookie 写入或读取。
- 真实扫码、官方页面体验和在线验证待用户验收。未提交、未打包。
