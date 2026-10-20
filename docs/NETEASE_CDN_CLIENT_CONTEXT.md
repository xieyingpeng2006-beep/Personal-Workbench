# 网易云新地址 CDN 403：桌面客户端标识修复（2026-10-19）

## 结论与对照证据

用户要求继续解决第1/5首新地址仍403的问题，并提供 `D:\Mineradio` 作为可用实现的本地参考。读取其安装目录中的源码后，对照了播放请求、客户端Cookie处理和音频探测流程；没有修改或运行Mineradio，也没有使用其账号。

在工作台同一账号、同一歌曲ID下，官方播放请求缺少桌面客户端标识是本次可复现的触发条件。原请求API返回200、有URL且非试听，但CDN返回403；为该请求补入 `os=pc` 后，官方重新分配的地址可返回206及MP3数据。没有证据证明网易云内部哪一项签名/路由规则导致拒绝，因此不把所有403概括为签名过期或无版权。

| 对照 | 结果 |
| --- | --- |
| 原网页播放API、原账号、Chrome UA | 新URL的m804/m704节点返回403 |
| HTTP/HTTPS、去Referer、不同Referer、去Range、128k/320k | 未解决 |
| 原请求加时间戳禁缓存 | 仍403；地址时间与官方Date对比尚余约1500秒 |
| 仅改interface官方域名 | 仍403 |
| 原域名/原API/原码率，仅补`os=pc` | 206，m801节点；保持原歌曲ID |
| Mineradio对应的客户端API/EAPI请求 | 两个ID均206，标准码率为MP3；不需引入EAPI才能修复 |
| 无账号、仅`os=pc`访问该VIP曲目 | 官方条目404，无URL；客户端标识不是账号凭证 |

失败曲目ID为 `1403215687` 和 `2015070228`。使用Mineradio请求方式的对照均取得非试听MP3，读取到ID3头；不存在用可播放的电视原声带ID替换失败曲目的情况。

## 最小实现

`src-tauri/src/music/netease.rs` 的 `playback_request` 在已有账号时规范化请求Cookie中的 `os` 字段为唯一 `os=pc`，保留其他字段。此标识只在构建官方播放POST时添加，不写回SQLite、不改变登录/独立验证状态。无账号请求继续不带Cookie。

仍使用原官方域名、`/api/song/enhance/player/url`、128k表单、共享HTTP客户端及原歌曲ID；CDN仍不带账号Cookie。未新增依赖、JS引擎、EAPI加密、第三方音源、同名匹配或域名替换。现有单Audio、恢复代际、暂停/seek和最多两次重取保持。

Mineradio参考位置：`resources/app/server.js` 中 `resolveNeteaseDirectSongUrl` 和 `probePlaybackAudioUrl`，以及 `node_modules/NeteaseCloudMusicApi/util/request.js` 的客户端上下文。Mineradio还包含音质遍历和站内同曲替换，这些并非本次必要条件，没有移植。仓库只独立实现经实测确认的请求标识规范化。

## 检查点与验证

修改前检查点：`WORKBENCH_ROOT\.codex-checkpoints\netease-cdn-403-20261019`，`before.bundle` 已校验，另保存已有未提交补丁和未跟踪文件。原HEAD为 `7c03dd7cad541568aebb256f89fe36c4410ae516`，上一轮断流恢复改动保留。

- 前端35文件333项全通过，前端构建通过。
- Rust171项全通过，4项既有按需测试忽略；新增旧/重复os字段规范化回归，已有匿名和账号请求断言保持。
- 探测脚本只在本机内存读取工作台账号并向官方API发送，记录状态/歌曲ID/域名/字节数，不输出Cookie或签名URL。未改用户账号、歌单或曲库数据。
- 严格Clippy及Rust构建通过，保留既有MSVC链接提示。开发版在1422运行，PID26560响应正常。
- 真实生产IPC和Rust代理验证两个原歌曲ID完整读取分别为3,837,825和3,863,085字节（与Content-Length相符）；中段Range请求均206/4096字节。
- 独立Edge实际播放两首歌，时长239.794604/241.373313秒；暂停后seek至66秒并续播越过72秒，再seek到末尾5秒正常ended，均无Audio错误。主窗口原Audio/src/暂停状态/队列索引保持，测试会话已释放。
- 首轮独立测试页跨来源访问本机媒体没有发出音频请求，改为相同来源的隔离测试页后通过；初次失败日志保留。证据为native-audio-result.json、native-audio-retry.log、dev.out.log及各测试/构建日志，位于本轮检查点。完整文件读取和分段播放不等于从头听完或主观无缝听感验收。未提交、未打包。
