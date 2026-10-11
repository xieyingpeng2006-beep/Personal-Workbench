# QQ音乐第一阶段：后端框架与失败降级

2026-10-11。用户已批准仅实施第一阶段，并明确要求遇到搜索/签名限制时优先降级和诊断，不继续追查VIP直链。本阶段已实现并完成自动验证，等待用户人工验收后才进入下一阶段。

## 检查点与范围

- 修改前HEAD：`2abe7facc3ab0e4015e65fa656f9577b49ff3fa5`。
- 恢复检查点：`WORKBENCH_ROOT\.codex-checkpoints\qqmusic-phase1-20261011\`，含已校验完整Git bundle、HEAD、工作区/暂存区补丁和父目录交接文档。本轮开始时Git工作区干净。
- 实现位于`src-tauri/src/music/qqmusic.rs`及`qqmusic/{credentials,request,response,diagnostics,tests}.rs`；只增量修改`music.rs`路由与`music/account.rs`的QQ凭证分支。
- 不修改前端适配器/标签/导航/队列、SQLite迁移、权限、播放器引擎或两个lockfiles；尚未实施V13。

## API与行为

沿用现有`music_search`、`music_lyric`、`music_play_url`，传`source: "qqmusic"`；账号沿用`set_music_cookie`/`has_music_cookie`，传`platform: "qqmusic"`。现有IPC的window/requestId取消入口保持不变，网络Future取消会释放请求，不后台脱离重试。

请求复用`music/http.rs`的共享Client，不创建新Client。固定官方MusicU域名，单接口2秒、整条操作5秒，包含响应体读取，响应最多2MiB。搜索使用`DoSearchForQQMusicDesktop`，歌词使用`GetPlayLyricInfo`，Vkey使用`CgiGetVkey`并由服务器解析默认文件名，不将songmid猜作media_mid。

搜索空列表/上游拒绝与Vkey空地址/上游拒绝最多追加一次历史`zzb`签名请求，签名输入与实际发送的JSON字节一致。`zzb`只作为兼容尝试，不声称支持当前所有网页签名；新版复杂挑战、VIP音质、跨源回退和第三方解析服务均未扩展。两次空搜索返回`[upstream_rejected]`，提示“可能暂无匹配或接口/签名受限”，不假报已成功搜索。

HTTP、顶层code、模块code、可选data.code分别检查；错误保留auth_required/permission/upstream_rejected/unavailable/service/network/timeout/invalid_response/storage分类。Vkey失败保留具体分类与安全原因，同时显示“该歌曲暂无版权/需VIP，或解析失败”；空URL不成功返回。仅返回通过校验的官方HTTPS音频CDN地址。

歌词支持明文/Base64 UTF-8、实体解码与0秒时间戳；明确空歌词正常返回空字符串，缺字段、超限、损坏/不支持的加密内容报错。统一返回已有MusicItem DTO，QQ歌曲以songmid作字符串身份，时长换算毫秒。

QQ Cookie检查同会话uin/key、重复/冲突凭证和Header注入，兼容核实过的字段别名；使用候选凭证请求GetLoginUserInfo，仅有昵称不视为验证通过。身份缺失返回unsupported并不保存，失败保留旧文件；成功仍经原Mutex读改写和原子保存，保持其他平台字段。清除不联网。未用用户真实QQ凭证测试登录成功路径，不承诺所有QQ/微信登录Cookie变体。

诊断日志仅含操作、签名模式、序号、耗时、HTTP/业务码、结果数量、歌词长度和地址是否存在，不输出关键词、身份、Cookie、authst、sign、vkey、原始响应或歌词全文。

## 验证与当前接口限制

- `npm test -- --maxWorkers=2`：30文件/304项通过，旧测试保留。
- `npm run build`通过。
- `cargo test --offline --locked`：170项通过，4个按需专项默认忽略；原147项保留，新增23项常规回归。
- `cargo clippy --offline --locked --all-targets -- -D warnings`、`cargo build --offline --locked`通过。既有MSVC linker_messages提示保留。
- QQ匿名官方网络专项已显式运行通过。无签名与zzb搜索均返回code=0/模块code=0但列表为空，实际返回明确降级；歌词成功解码；Vkey返回104009，保留service分类与失败提示；匿名账号模块1000被识别为auth_required。首次冷连接曾触发2秒超时，已保留原日志，未放宽预算。
- 已运行`npm run tauri dev`，原生窗口Responding=true并保留。仅本次启动环境开启127.0.0.1:19227调试，未写项目配置，复用既有P4.4 WebView profile。
- 原生WebView2真实IPC验证：空搜索输入/非法songmid正确拒绝、先取消的RequestId不发起搜索、无效QQ Cookie未保存；QQ未配置时搜索正常降级，歌词返回2548 UTF-8字节/68行，Vkey空地址经过有限尝试后返回unavailable。真实官方接口随请求环境可返回空地址或业务拒绝，不将二者冒充可播放。
- 原生探针保持原Audio对象/src/队列/暂停状态不变，不修改账号、曲库、应用或背景。脚本、JSON结果、Cargo/官方网络日志在检查点目录。

## 人工验收与下一阶段

当前UI仍为网易云/酷狗/本地三源；第一阶段后端接入不会提前显示QQ标签。可在开发版WebView DevTools控制台按下例检查只读IPC（一次一条）：

```js
await window.__TAURI_INTERNALS__.invoke("music_search", {
  source: "qqmusic", keyword: "晴天", requestId: crypto.randomUUID()
});

const lrc = await window.__TAURI_INTERNALS__.invoke("music_lyric", {
  source: "qqmusic", id: "0039MnYb0qxYhV", requestId: crypto.randomUUID()
});
console.log({ characters: lrc.length, lines: lrc.split("\n").length });

await window.__TAURI_INTERNALS__.invoke("music_play_url", {
  source: "qqmusic", id: "0039MnYb0qxYhV", requestId: crypto.randomUUID()
});
```

真实账号保存、VIP可播性和人工交互验收尚未确认。本轮不打包、不自动提交Git；V13、前端适配器/第四队列和UI须后续明确确认后实施。
