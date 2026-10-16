# LX 兼容层与 IPC 接入（2026-10-13）

本轮用户已授权实施。承接 Supervisor / Windows Job Object / V15 / HTTP Broker 的 325 前端、220 Rust 基线；早期 325/194 及仅引擎准入的暂停点属于历史。

## 可使用的入口

音乐播放器 → **LX 音源**：填写精确运行域名（API 和音频 CDN），选择本地 `.js` 或输入 HTTPS 脚本 URL。脚本保存为禁用，点击“检查并启用”后才能搜索/解析。标准 LX 只承诺 `musicUrl` 解析，没有通用搜索；只有显式注册 `lx.wb.registerSearch` 的脚本显示插件搜索。试听使用原有唯一 Audio 和独立临时 LX 队列，不扩展持久化歌单/歌词表。

本轮没有宣称所有第三方 LX 脚本都兼容。提供 `on(request)`、`send(inited)`、Promise、回调式 `request` 及取消函数、有限 `setTimeout/clearTimeout`、UTF-8/Base64/hex buffer 和 MD5。暂不实现 Node、模块加载、文件系统、AES/RSA、zlib、自动更新、插件歌词/封面和账号功能；缺失能力导致检查或调用失败，不授予额外权限。

## IPC 契约

- `lx_pick_source_file()`：Rust 原生选择器，读取最多 1 MiB UTF-8 `.js` 普通文件，拒绝链接/重解析点；只返回 `{token,name}`，不返回路径。token 绑定窗口、单次使用、120 秒过期。
- `lx_import_source({args:{sourceId?,name,input,allowedDomains}})`：`input` 为 `{kind:'file',token}` 或 `{kind:'url',url,download_domains?:[]}`。脚本下载只信任初始 URL 的精确域名及显式下载重定向域名；不自动加入运行白名单。保留 `{args:{name,script,allowedDomains,sourceId?}}` 供受控测试使用，二者只能选一个。全局最多两个并发导入。导入/更新先按 SHA-256 原子存文件，再事务提交版本引用，更新默认停用并撤销旧 Worker/媒体。
- `lx_list_sources()`：id/name/version/file_hash/enabled/capabilities。能力缓存仅内存，重启后可点击检查能力。
- `lx_set_source_status({sourceId,expectedVersion,enabled,requestId})`：启用先运行隔离 Probe，验证声明和版本/状态代际；失败不产生启用提交。停用按版本提交并撤销该插件任务/媒体。
- `lx_search({sourceId,catalogId,query,cursor?,requestId})`：必须有 `wb.search.v1`。最多 50 条，字段长度受限；musicInfo 仅保留受控歌曲标识/元数据，删除路径、Cookie、URL 等额外字段。
- `lx_get_play_url({args:{sourceId,catalogId,musicInfo,quality,requestId}})`：requestId 必须为 UUID，返回 `{url,session_id,version}`；URL 是 loopback 代理，不把真实 CDN URL 或请求头交给前端。
- 使用现有 `cancel_request`、`music_release_session`、`music_suspend_session`；取消先失效前端代际，后端终止 Job，前端用已知 UUID 撤销迟到会话。
- 旧实验 `lx_test_source` 不再注册，防止绕过启用状态执行；真实进程测试直接调用 Supervisor。

```mermaid
sequenceDiagram
  participant UI as 前端唯一播放器
  participant Host as IPC / 注册表与代际门控
  participant S as Supervisor / Job Object
  participant W as 独立 QuickJS Worker
  participant B as HTTP Broker
  participant M as 音频流代理
  UI->>Host: lx_search / lx_get_play_url
  Host->>Host: enabled + 版本 + SHA-256 校验
  Host->>S: 同一门控内同步注册任务
  S->>W: 私有有界帧 / 初始化 / 操作
  W->>B: request(url, options)
  B->>B: 域名、每跳重定向、全部 DNS 地址校验
  B-->>W: 有界响应 / 固定错误码
  W-->>Host: 搜索结果 / musicUrl
  Host->>Host: 复核版本与状态代际
  Host->>M: 创建无 Cookie 的插件媒体会话
  M-->>UI: loopback URL / Range 流
```

## 隔离与限额

JS 堆 64 MiB、栈 512 KiB；检查并启用（Probe）独立预算 15 秒，搜索/解析总预算仍为 5 秒（含每次 Worker 初始化）；Job 内存 192 MiB、CPU 10%、进程数 1；全局最多两个 Worker、每插件一个、不排队。注册与停用使用同一注册表门控，避免快照完成后又启动已停用版本。future Drop、取消、超时和窗口销毁均终止 Job/回收进程，并取消所属网络任务。输出错误不携带插件异常文本。

初始化诊断（2026-10-14）：主进程 stderr 按执行 UUID 记录启动/子进程建立、RuntimeReady、CompatReady、ScriptEvalStart/End、AwaitInited（尚未初始化时）、Inited，以及最终耗时/最后阶段/未结束 HTTP 数。ScriptEval 耗时包含解析和同步执行，不能单独归因为解析慢。HTTP 仅记录序号、耗时、固定错误码、状态码；不记录脚本、URL、请求头、body 或凭证。Worker 的 stderr 与协议管道共用，诊断必须走固定枚举帧；每阶段最多一次，禁止直接打印任意脚本文本。Probe 超时返回 init_timeout，UI 显示“插件初始化超时，可能是脚本过大或包含复杂的同步网络请求”；该提示是可能原因，实际以日志为准，Broker 仍是异步且单请求最多 3 秒。

用户脚本不再被引擎强制加严格模式，保留脚本自身的 `use strict`；宿主兼容层仍为严格模式。此调整只修正普通 JavaScript 的赋值语义，不提供文件、账号或额外网络绑定，不修改第三方脚本及其自校验逻辑。

解析错误诊断补充（2026-10-14）：按用户要求，开发版增加独立 `JsError` 帧，每次执行最多一条，name/message/stack 分别最多 64/512/2048 字符，主进程再校验字节上限。同步求值/调用异常、JSON body 解析失败和操作 Promise 拒绝记录类型、消息及堆栈，脚本文件名固定为 `lx-source.js` 以保留行列号且不暴露磁盘路径。终端输出使用 JSON 转义，常见凭证字段、URL和长 token 脱敏（启发式脱敏，不保证任意自定义文本完全无敏感信息）；发布版不打印详情，UI/业务 IPC 仍只收到固定错误码。异常对象的 getter 抛错会降级，日志诊断仍受原 Worker 截止/内存和 Job 限额约束。

极简 B 计划见 `examples/lx/test.js` 和同目录 README：白名单填写 `www.soundhelix.com`，检查启用后使用默认歌曲 JSON 解析试听。该脚本忽略歌曲参数，固定返回公开 SoundHelix MP3，仍经 Broker 与媒体代理；probe 成功不等于网络请求完成或音频出声通过。

Broker 只允许 HTTPS/443 精确域名。连接使用受检 DNS 返回值，任一私网/保留地址、混合回答或超限地址集均拒绝；无系统代理、Cookie jar、自动解压或自动重定向。每一跳重新核验；最多三次重定向；POST 不跨域转发 body。只允许 GET/POST/HEAD，头仅 Accept、Content-Type、受白名单校验的 Referer；Cookie/Authorization/Host/Range 等插件头被拒绝。body ≤64 KiB，API 响应 ≤256 KiB，超时 ≤3 秒；每次执行总请求 ≤8、并发 ≤4，定时器 ≤32。

音频单独流式代理，不受 API 文本体上限；仍使用同一 Broker 域名/DNS/重定向控制且不读取官方账号。只接受音频/受支持二进制 MIME，最多八个插件会话、四个插件流；官方媒体不消耗插件流配额。GET/HEAD/Range/206/416、取消和停用撤销沿用媒体会话实现。

Job Object 是资源和进程故障隔离，不是 AppContainer。本轮保证的是 JS 暴露能力和测试过的资源/故障路径，不能声称任意原生引擎漏洞绝无影响。已有通用文件/SQL IPC 的前端权限边界未在此轮重新设计，Worker 没有这些桥接。

## 验证与恢复

检查点：`WORKBENCH_ROOT\.codex-checkpoints\lx-compat-20261013`，HEAD `323bb00a6262dec71ad0bd4723244be7ce27165b`，已校验 Git bundle 和 SQLite backup/integrity。V1–V15 原迁移不变，本轮无需新迁移。测试音源/本地 HTTP fixture 不用真实账号，测试数据库与正式库隔离。

- 前端完整回归 335 项；Rust 常规 232 项（207 库 +7 LX 兼容 +14 引擎准入 +4 Supervisor）。原故障入口仍由驱动显式执行；浏览器专项另行显式执行。
- `cargo clippy --offline --locked --all-targets -- -D warnings`、前端构建、Rust Debug 构建通过，既有 MSVC linker_messages 提示保留。
- Worker 测试覆盖初始化失败、异步初始化/回调/取消、搜索能力区分、无本地/账号/网络全局、请求限额、堆超限/死循环/挂起、同步注册后立即取消。注册表覆盖事务失败、版本回退保护、磁盘重开和哈希篡改；Broker 覆盖 SSRF、混合 DNS、重定向、凭证头拒绝、body/超时上限。
- 自建 Worker→Broker JSON 回调→解析→媒体代理测试通过，Range/206/416、停用只撤销插件媒体而保留官方会话。
- 真实 Edge HTMLAudio：官方代理及插件 Broker 代理均验证 10 秒自建 WAV、播放推进、暂停、seek 7 秒、恢复。
- 原生真实 IPC 自建音源：导入/检查启用/扩展搜索/解析/SSRF/停用回收死循环/初始化失败保持禁用通过。初始 Audio 空闲，Audio/src/队列/暂停位置保持，8 次 UI 探针最大 5ms；不冒充原生正在出声验收。

播放隔离压力专项发现并修复一次管道竞态：Worker 提前完成时，迟到 HTTP 回复可能遇到已关闭输入。Supervisor 现在继续排空输出读取最终结果，避免把成功误报为 pipe_closed；“八次请求后第九次被拒绝”重复 20 轮验证。首次失败日志保留为 browser-smoke-first.log。

后续完整音源管理、版本回滚 UI、聚合搜索/匹配回退和持久化插件歌单仍属于后续阶段。真实第三方音源、原生文件选择器交互、账号/CDN 在线出声及最终听感由用户验收。

最终补充（2026-10-14交付）：`npm test -- --maxWorkers=2` 335项通过；默认高并发与其他检查同机运行时，12项既有UI用例触发5000ms超时，原断言与超时保持，负载日志保留为frontend-tests-contention.log。Rust完整回归232项和严格Clippy/Debug构建均已再次通过。

`scripts/lx-compat-browser-smoke.mjs` 的local/netease播放与暂停两轮故障矩阵均通过；网易云IPC为测试替身。`scripts/lx-ui-browser-smoke.mjs`通过400/736/1280px亮暗六组检查，代表截图已查看。原生运行脚本为`scripts/lx-compat-native-smoke.mjs`。

数据库只读核验：integrity=ok、FK错误0；20表中19表与备份相同，music_accounts只存在revision/checked_at/failure_code变化，Cookie不变。本轮不回滚现有验证状态；临时插件注册/版本记录均清理为0行，孤立内容哈希文件保留。测试使用隔离数据库，不清理用户业务表。

2026-10-14续接时开发进程已结束，重新启动供验收；未生成安装包或提交源码。最终原生选择器、第三方音源兼容与听感由用户验收。


## 2026-10-14：resolve 成功但未加载的修复

真实用户 test 音源的 V15 `allowed_domains` 原为 `[]`。上方导入域名输入框编辑不会写回既有版本；Worker返回直链成功后，`create_plugin` 的域名检查拒绝该地址，尚未创建loopback会话，也未向Audio赋值。因此这次不是跨域或解码失败。

列表现在返回 `allowed_domains`，管理UI显示真实保存值并提供独立编辑。新增 `lx_set_source_domains(sourceId, expectedVersion, allowedDomains)`：核验文件哈希，事务复制原文件引用到新版本，通过current_version CAS提交，强制停用并取消旧Worker/代理会话，用户重新检查启用；失败或旧版本请求回滚，保留旧策略。新导入字段与已有音源字段明确分开。不新增迁移，不放宽白名单或DNS/SSRF限制。

`[lx-media]` 日志分别标明 proxy_validation 拒绝和 proxy_ready 的本地地址。开发版Console的 `[audio]` 记录src_assigned/durationchange/error/播放拒绝及readyState、networkState、MediaError code/reason；远端签名地址和本地会话令牌不出现在Audio日志。沿用原6个事件监听器，不新增Audio。

SMTC元数据校验补齐qqmusic/lx来源；LX不提供系统封面网络地址，空id/title发送null清空元数据，空artist/album正规化。元数据同步失败仅开发Console告警，不弹Toast，不因timeupdate无限重试，也不影响播放。

检查点：`.codex-checkpoints/lx-playback-20261014/`，包含完整代码快照与SQLite一致性备份（integrity=ok）。343前端/239 Rust（209库+12兼容+14准入+4监管）、严格Clippy与两端构建通过。第一次旧V13磁盘测试清理遇Win32 32，原断言保持，完整复测通过；前端生命周期回归保持原6监听器断言，最终全部通过。

原生真实测试（native-playback.json）：对用户已填写授权的test音源保存www.soundhelix.com并重新启用，保留原SHA-256及历史版本。真实代理返回206/audio-mpeg、bytes0–127/8945229；同一个Audio readyState4，时长372.715秒，进度1.483秒，seek12后推进到13.136秒。测试临时静音，最终暂停并恢复原muted；听感仍由用户确认。开发版已重启并保留，日志tauri-final.err.log。

## 2026-10-14：3.js resolve 定位与基础 API 兼容

真实已导入 3.js（10595 字节，SHA-256 8321e096f476635233bdefb9efd68bd690436ccee85b11279c1fd2e2e591c6e3）在原版 Worker 中稳定复现 `TypeError: not a function`，位置 `lx-source.js:266:17`，对应 console.group。该脚本在线 musicUrl 使用远端服务，并没有在本地调用 AES、Buffer 或 TextEncoder；不能根据网易云来源推断其本地加密依赖。

已支持 console.group/groupCollapsed/groupEnd 等常见方法为无输出操作，不输出插件任意内容。开发 js_error 日志增加 operation 和独立 location，保留 name/message/stack；异步 HTTP 错误保留原始请求调用栈，拒绝的请求头仅显示名称、不显示值。业务 IPC 仍只返回固定错误码，发布版不输出 JS 详情。

新增 child-only polyfills.js，无新依赖：
- Buffer 的 from/alloc/concat/isBuffer/byteLength、toString/slice/subarray/toJSON；UTF-8、hex、base64、latin1/binary/ascii 编解码。单次数据最大 256 KiB，保留 Worker 64 MiB 堆与原预算。它是明确的有限子集，不是完整 Node Buffer。
- TextEncoder encode/encodeInto 支持中文、补充平面字符与孤立代理项替换；TextDecoder 支持 UTF-8、fatal 与 BOM，其他编码/stream 明确拒绝。
- 原 MD5 保留；WebCrypto subtle.digest 支持 SHA-256/384/512，复用 Rust sha2。AES/RSA、随机数和其它 WebCrypto 操作明确抛 UnsupportedAPIError 并标明 API，不返回伪造的密码学结果。

原脚本修复后已越过 console.group 并进入 HTTP。当前准确阻塞为 `UnsupportedAPIError: Unsupported API: lx.request headers User-Agent, X-Request-Key (header_forbidden)`，调用栈 `lx-source.js:42:18 -> 104:24 -> 276:56`。Broker 仍只授权 Accept/Content-Type/Referer，未静默放宽网络/凭证请求头能力。该结果不是解析成功或真实播放验收；后续适配需针对这两个请求头及跨域重定向的转发策略处理，而不是盲目增加加密算法。

本轮检查点在父目录 `.codex-checkpoints/lx-resolve-20261014/`：before.bundle/head.txt、before-resolve.log、after-resolve.log。新增 opt-in 测试 `local_source_resolve_diagnostic` 由 LX_DIAGNOSTIC_SCRIPT 指定本机文件，使用空域名策略、不改写脚本、不联网、不修改数据库。原脚本不复制进仓库。最终验证结果见 AGENTS 第五十四节与 PROJECT_SUMMARY 7.45。

## 2026-10-14：HTTP 请求头授权与 V14 测试清理

HTTP Broker 的请求头允许列表现在是 Accept、Content-Type、Referer、User-Agent、X-Request-Key（大小写不敏感）。Cookie、Authorization、Host、Proxy-Authorization、Set-Cookie 有优先禁止规则；其它未列入允许列表的头仍拒绝。字段数仍最多8、单值2048字节，非法控制字符、CR/LF注入和大小写重复头均拒绝。

每跳继续检查已保存的精确域名、HTTPS443和公网DNS。User-Agent由插件提供，不注入宿主账号；Host由HTTP客户端按实际目标生成，插件不能覆盖。X-Request-Key同源重定向保留，跨源跳转时与Referer一起永久移除，即使后续跳回原域名也不恢复；跨域POST body仍拒绝，不改旧限制。

日志示例：`[lx-broker] header_rejected name=cookie reason=forbidden_header outcome=header_forbidden`。只打印固定头名称和固定原因，不打印值、URL、Cookie或Key，未知头名称显示[unlisted]；跨域移除记录header_dropped。拒绝只影响该次请求，合法并行请求仍继续，Worker可捕获回调错误并继续执行。含禁止头的单次请求整体拒绝，不静默删除后伪装成原请求成功。compat.js的诊断允许列表同步更新。

V14迁移SQL与账号业务代码不改。原测试的pool.close()可能与连接归还时的后台SQLite关闭竞态相遇；测试改用max_connections=1，显式取得并close连接以等待SQLite worker退出，再关闭池、重开验证、关闭并删除临时文件。保留全部原断言，新增文件确实删除断言；没有添加忽略错误/无限重试/固定sleep。最终验证、检查点及dev状态见AGENTS第五十五节与PROJECT_SUMMARY7.46。

## 2026-10-15：3.js 域名拒绝、脚本日志与网易云媒体 Referer

用户本次0:00无声的实际终端证据为 `resolve outcome=script_error`，`Error: domain_forbidden`，源调用栈 `lx-source.js:42:18 -> 104:24 -> 276:56`。这次未返回musicUrl、未创建新的媒体会话。只读核对V15显示3.js版本保存的域名为空或仅music.163.com，原脚本API_URL实际为 `88.lxmusic.xn--fiqs8s`。需要在当前选中音源的运行域名中明确授权实际解析服务，保存并重新启用；网易云分类不等于脚本直接访问网易云官方API。未自动修改用户域名授权或数据库。

开发版console通过独立、有界协议事件转发到宿主stderr，包含operation、level、源文件location和message。每次执行最多32条、每条512字符；JS/native发送端和Supervisor均验证边界，超过后省略后续日志。保留文字执行节点及对象自有数字code/statusCode，不递归序列化响应、musicInfo、headers或调用对象getter/toJSON。URL与常见凭证标记脱敏，宿主再次脱敏并JSON转义终端控制字符；发布版关闭console转发。现有js_error的name/message/stack继续保留，业务IPC仍是固定码。不是无损的原始console转储。

Broker的domain_forbidden开发日志补充规范化host和实际allowed_domains，避免只显示泛化失败。媒体访问走独立open_media入口，在每跳通过原精确域名/HTTPS443/公网DNS检查后，对music.126.net、music.163.com及其真正子域补固定 `Referer: https://music.163.com/`。这是无凭证的宿主常量，不要求额外授权Referer本身；脚本自带Referer仍执行原策略。跳到其它域名不携带此常量，不新增Cookie/Authorization或通配域名授权。终端新增upstream_start（host、方法、hop、Range是否存在、Referer是否启用）、upstream_response（HTTP状态）、upstream_failed（固定原因），不记录签名URL或正文。

检查点 `.codex-checkpoints/lx-console-20261015/` 保留本轮前的全部未提交补丁及旧终端证据；上轮请求头/V14修复保留。验证结果及最终dev状态见AGENTS第五十六节与PROJECT_SUMMARY7.47。真实第三方在线解析和听感仍需使用获授权的目标域名复测。

## 2026-10-16：纯官方测试音源与手动 MUSIC_U 的精确例外

按用户最新要求停止适配第三方3.js，新增examples/lx/netease-official-test.js和独立测试说明。它使用已有网易云官方普通表单播放接口（ids/br），没有调用加密API；不因空直链而猜测需要AES/RSA。校验输入、HTTP/业务/歌曲状态、实际id、空URL、试听标志及网易云媒体域名，HTTP媒体URL升级HTTPS后仍经原精确域名授权与媒体代理。Probe不联网，开发日志仅固定节点、数字码和CDN域名，不打印凭证/签名URL/响应正文。

用户本轮明确授权脚本通过lx.request携带手填Cookie，覆盖此前全面禁止Cookie的要求，但仅增加以下例外：目标必须是HTTPS443的music.163.com/api/song/enhance/player/url（不带query/userinfo/fragment），方法POST，Cookie只包含非空MUSIC_U值；保持2048字节/字段总数/重复头/控制字符校验。域名仍需已保存授权。任意重定向永久移除Cookie；媒体代理不接收它。其它Cookie和Authorization/Host/Proxy-Authorization/Set-Cookie仍拒绝，日志不含值。不读取宿主账号/数据库凭证、不新增迁移或Cookie jar。

占位值为空的脚本纳入仓库。用户应在仓库外个人副本填写自己的MUSIC_U值再导入；含凭证副本会随正常脚本导入保存在本机，不应提交或分享。测试方法及可区分的错误码见examples/lx/NETEASE_OFFICIAL_TEST.md。匿名在线HTTP 200/code200/item404无URL不等于播放成功；带真实凭证与出声仍需用户验证。检查点、测试和dev状态见第五十七节/7.48。

## 2026-10-16：完整 Cookie 过滤与 JSON 歌曲输入

用户本轮明确要求从完整Cookie中只放行MUSIC_U，覆盖上一节对额外Cookie字段整次拒绝的行为。Broker现在对最多8192字节的原始Cookie进行有界解析，仅保留唯一非空MUSIC_U，输出仍限制2048字节。其它字段全部丢弃；重复MUSIC_U（即使值相同）、空值、控制字符或超限仍拒绝。最终HTTP请求只使用校验过滤后的头Map。精确官方接口/方法、已保存域名、公网DNS及任意重定向剥离规则保持；Authorization/Host等仍拒绝。

安全日志`header_sanitized name=cookie retained=MUSIC_U discarded_fields=N`只打印固定保留名和丢弃数量，拒绝仅打印固定原因。脚本1.1.0同时支持原始值、MUSIC_U=值、完整Cookie，提前提取唯一字段，避免旧脚本在完整Cookie前再拼一个MUSIC_U=。仓库占位保持空，用户已填写内容保留在本机私人修正版中，不进入提交/测试/文档。

表单原有JSON.parse正确，新增DOM回归确认`{"songmid":"1430287528"}`作为对象传递；脚本兼容对象、JSON字符串，以及JSON对象误填进songmid字段的情况。有界解析后只接受数字ID，不对对象调用String充当ID，明确拒绝空值/数组/非法数字。回归确认发出ids=[1430287528]。不放宽IPC歌曲字段过滤，不改Audio。

验证和当前导入源同步结果见第五十八节/7.49，本轮检查点`.codex-checkpoints/netease-input-fix-20261016/`。
# 删除已导入音源（2026-10-16）

音源管理面板在“检查并启用”附近提供“删除音源”，二次确认显示名称和停止任务/试听提示。取消不调用后端；确认后的提交不可假取消。只删除用户选择的音源，不自动批量清理旧测试插件。

`lx_remove_source({id, expectedVersion?})` 在统一 RegistryLock 下校验可选版本、先写入停用状态、失效能力/运行代际、撤销插件媒体会话并等待 Windows Job/Worker 回收，再事务删除 V15 注册记录和该源全部历史版本。不读取脚本即可删除损坏或缺失文件的注册项；停用/回收失败不继续删除，SQL 失败保留记录及脚本。V1–V15 SQL 未改动。

脚本清理限于应用数据目录 `lx-sources/<SHA-256>.js`，保留被其他音源任意历史版本引用的哈希；原始导入文件不删除。文件路径只由校验后的哈希生成，拒绝链接、reparse point 和目录，不递归删除。成功提交后仅清理没有任何版本引用的文件。

SQLite 与文件系统不能组成同一个原子事务，故先写受控目录中的 `remove-<UUID>.json` 哈希清单，再提交数据库删除。文件被占用时返回 `{cleanup_pending:true}`，界面明确提示“记录已删除，文件清理失败”并提供重试；清单不含脚本或凭证，保留至清理成功。重新打开管理面板会重试已删除记录对应的清单（每次最多 64 份）；事务失败且记录仍存在时绝不自动删除它。每次重试重新检查共享引用，避免误删后来导入的相同脚本。

前端仅移除目标插件的临时队列项，目标插件正在播放/解析时停止并取消；不自动播放其他歌曲，也不重建 Audio，其他插件/官方/本地播放保持。新增前端确认/取消/提交/失败/重试/卸载和播放隔离测试；Rust 覆盖全版本删除、共享历史引用、CAS、事务回滚、缺失/错误类型文件、Windows 文件占用和恢复、真实 Worker 回收。`scripts/lx-remove-native-smoke.mjs` 仅操作自己创建的临时音源，经真实 IPC 校验数据库、哈希文件、运行任务、媒体租约及现有状态不变。

