# 个人工作台

Tauri v2 + React 19 + TypeScript + Rust。全部已完成功能见 [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md) 1.1，协作约定见 [AGENTS.md](AGENTS.md)。父目录交接副本同步维护；仓库副本纳入 Git。

所有命令从本目录执行：

```powershell
npm run dev          # 仅前端
npm run tauri dev    # 桌面开发
npm test             # 全部回归测试，含真实 CLI 发布失败门禁
npm run build        # 类型检查与前端生产构建
npm run release      # 前端构建成功后再打包 NSIS
```

发布入口调用 tauri build，beforeBuildCommand 强制 npm run build。前端失败即终止，即使存在旧 dist。直接 npm run tauri build 也经过该门禁；不要清空 hook 绕过失败。

后端在 src-tauri 目录顺序检查：

```powershell
cargo test --offline --locked
cargo clippy --offline --locked --all-targets -- -D warnings
cargo build --offline --locked
```

前端通过 useNavigation/useApps/useReminders/useAppDialogs 拆分状态，Sidebar/AppDialogs/AppsManagerDialog 拆分呈现。音乐引擎仍为 player.ts 全局单例，切页和关面板不断播。

后端 lib.rs 负责组合与注册，snapshot/launcher/migrations/files 分别负责快照、启动器、迁移和文件访问；保留全部 IPC 和既有迁移。

当前测试基线：前端 29 文件 / 297 项，Rust 140 项。P3 适配层与本地曲库已完成验收，P4.1–P4.4 的系统集成、元数据/封面、歌词、歌单/M3U 与播放器布局已纳入当前交付；P4.5 液态玻璃、独立背景、歌词拖动、列表封面、品牌图标及收尾修复已完成并全部验收通过。正式 release 构建结果、安装包路径和校验值见 PROJECT_SUMMARY.md 7.32。历史暂停描述不再代表当前状态。

播放器直链解析复用 HTTP 连接池，酷狗单接口最多 2 秒、总解析预算 5 秒。同曲加载合并，直链缓存 60 秒（失败/账号变化失效），进度/歌词/队列独立订阅；暂停恢复不重新请求直链。网络预算不等于点击到出声时长。
