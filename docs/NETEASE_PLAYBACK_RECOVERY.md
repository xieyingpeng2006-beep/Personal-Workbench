# 网易云在线播放恢复（2026-10-19）

> 后续修复：本文“新地址仍403”为当时诊断。2026-10-19继续对照本机Mineradio后，已定位官方播放请求缺少桌面标识，补`os=pc`后原歌曲ID可取得206音频。最新实现及真实验证见 [NETEASE_CDN_CLIENT_CONTEXT.md](NETEASE_CDN_CLIENT_CONTEXT.md)。本文断流恢复机制继续保留。

## 实际证据与范围

用户已确认官方 WebView 登录正常，本次只修复播放恢复、代理请求头和错误分类。检查点位于 `WORKBENCH_ROOT\.codex-checkpoints\netease-recovery-20261019`，before.bundle 已校验，起点 `7c03dd7cad541568aebb256f89fe36c4410ae516`。

原开发日志记录：Audio 在 69.271334 秒报告 code=2、`PipelineStatus::PIPELINE_ERROR_READ: FFmpegDemuxer: data source error`；另外多次在 0 秒报告 code=4。历史播放 API 返回 HTTP=200、顶层 code=200、歌曲 code=200 且存在 URL。旧日志没有 CDN 状态，不能据此证明签名过期，也不能将 VIP/fee 当成无版权。代理原来已有 Referer 和默认 Chrome UA，流请求覆盖为 86400 秒，因此不是普通 JSON 客户端的 15 秒总超时导致截断。

## 实现

- 保留唯一 Audio，监听 error、stalled、waiting。网易云网络错误/code 4 可重取官方地址；持续 8 秒没有播放进度才处理 stalled/waiting，正常缓冲、暂停、本地文件和解码错误不会发起地址恢复。
- 同一次播放最多自动重取两次，合并并发错误；MusicService 强制丢弃本曲缓存和旧合并请求。仅替换媒体会话，保留队列、歌词、封面和进度。
- 等待新资源 metadata 后恢复 seek，再按最新播放意图续播；恢复期间的暂停和新 seek 生效。切歌、账号失效、卸载/HMR 会取消旧任务；metadata/play 等待有 15 秒上限。短于续播位置的音频明确失败，不从零播放冒充恢复。
- 每次代理请求及重定向明确设置 Windows Chrome User-Agent 和 `Referer: https://music.163.com/`，保留 Range、HTTPS/CDN 白名单与 Cookie 隔离。新增 HTTP 状态、是否 Range、连接失败/流读取失败诊断，不输出签名地址或凭证。
- 官方播放诊断记录数字歌曲 ID、顶层/歌曲 code、URL 是否存在、fee、payed、flag、expi、br、试听标记。无 URL/404 提示“获取播放地址失败”；仅明确版权消息映射为“暂无版权”，不凭 fee/VIP 猜测。

## 验证与限制

- 前端 35 文件/333 项全量通过（保留原 324 项，新增 9 项恢复测试），前端构建通过。
- Rust 170 项通过，4 项既有按需测试忽略；offline/locked 严格 Clippy 和 Rust 构建通过。保留既有 MSVC 链接器提示与 Vite 大块提示。
- Rust 真实 loopback 测试验证 GET/HEAD/Range、UA/Referer，以及 403/404 状态保留。前端回归覆盖重复错误合并、暂停/seek、晚到 URL 切歌隔离、超时、限次、本地/解码排除和错误分类。
- `scripts/player-recovery-browser-smoke.mjs` 使用隔离 Edge、合成 180 秒 WAV 和 IPC 替身。截断真实 HTTP 音频流与持续停止供数两个场景，均保留同一个 Audio，重取一次地址，从约 69.00 秒继续播放；不代表真实网易云账号/版权验收。Edge 隔离测试配置仅授予该临时来源的 loopback 权限，不更改生产权限。
- 早期两次搜索超时，最终1422开发版真实只读探测成功：第1首1403215687（同名专辑）及第5首2015070228（电影原声带）均HTTP/API/song code=200、有URL、fee=1、payed=1、br=128000、expi=1200、trial=false；新地址的CDN Range请求立即403。电视原声带1443886268同样返回地址，CDN为206/audio-mpeg。已定位前两首为CDN拒绝，不是API404/空URL；不能凭403判为版权或确认签名过期。Cookie只由现有后端读取，未输出或改写；探测后会话释放，原Audio/src/暂停状态保持。
- `npm run tauri dev` 已启动保留，日志在上述检查点 dev.out.log / dev.err.log。用户复测原中断曲目和 seek；第1/5首在新地址仍被CDN拒绝时会有限重试后提示失败，不承诺绕过上游拒绝。真实歌曲完整连续播放和是否听感无缝仍待人工确认。本轮未打包、未提交。

复跑浏览器专项：先启动开发服务器，设置 `PLAYWRIGHT_MODULE` 为本机 Playwright 模块路径（当前临时端口需同时设置 `WB_VITE_URL=http://localhost:1422`），运行 `node scripts/player-recovery-browser-smoke.mjs`；再设 `WB_RECOVERY_MODE=stalled` 复跑持续停滞场景。

开发启动补充：原端口1420被另一个AIQuotaCenter项目占用，未停止该项目。本轮用检查点内dev-override.json将beforeDevCommand/devUrl临时覆盖为1422，通过start-dev-1422.ps1运行npm run tauri dev；生产配置未改。最新启动日志为dev-1422.out.log/dev-1422.err.log。

## 续接复核（2026-10-19）

- 从关联聊天续接后核对当前源码和开发日志，没有新增业务代码改动。播放器专项 `playerRecovery`、`playerLifecycle`、`player` 共41项通过。
- 重新运行隔离Edge合成HTTP测试：截断流恢复至69.00246秒，持续停滞恢复至69.012879秒；两者均保持同一Audio、只重取一次地址、恢复播放且无播放器错误。
- 1422开发服务及原生窗口仍在运行，窗口PID24188、Responding=True。最新已有日志继续显示1403215687的官方API返回地址，但初次和两次重取的CDN均403；1443886268及1473442003有206响应。本次没有再次发起真实账号请求，未操作用户播放状态。
- 本次仅复跑上述专项；333前端/170 Rust及构建、Clippy为上一轮记录。真实歌曲完整播放及听感仍待人工验收，不将合成测试或206响应当作验收完成。未提交、未打包。
