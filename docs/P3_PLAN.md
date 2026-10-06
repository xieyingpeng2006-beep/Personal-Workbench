# P3 音乐源适配层与本地曲库（方案已获批准）

日期：2026-10-07。用户已批准方案并要求逐阶段人工验收：阶段一已实施，等待人工验收；阶段二和阶段三须在上一阶段人工确认后开始。

## 阶段一实施记录

- 前端新增 lib/music 的 types、bridge、context、errors、service 与 netease/kugou/local 适配器；网易云搜索、直链、歌词、账号及歌单均通过适配层调用原 IPC。duration_ms 正确转换为 durationMs；cookie 状态只显示已配置。
- MusicService 接管唯一的直链缓存、解析任务合并、账号失效和准确跨源匹配。PlayerEngine 保留 Audio、媒体事件和整个播放启动任务合并（包含 audio.play）；这是媒体启动合并，不是第二份直链缓存。
- RequestScope 增加随取消失效的 AbortSignal；上下文只在前端传递，IPC 仍使用独立 requestId。写入账号不作假取消，成功后缓存失效及取消旧播放器任务不依赖组件是否仍挂载。
- MusicPlayer 接入搜索、账号、歌单适配层；账号保存有并发 guard，初始账号读取按平台代际过滤。回退显示实际歌曲元数据，队列保留原请求；暂停恢复、切页与分区订阅保留。
- 后端 music.rs 保留七个音乐 IPC 兼容命令，拆出 music/http.rs、account.rs、netease.rs、kugou.rs。原连接池、账号原子文件存储、酷狗 2/5 秒预算及取消保持。
- 本地 adapter 此阶段仅桥接原会话 Blob 播放，声明索引搜索/歌词尚不支持；未添加 V9、dialog 或 asset 权限，待阶段二实施。
- 保留原 61 项前端测试与 13 项 Rust 测试；酷狗缓存测试改用歌名/作者匹配的候选，歌词 Profiler 测试等待独立歌词结果后采样，原断言保留。新增 11 项 MusicService 契约测试，合计前端 13 文件/72 项。
- npm test（72 项）、npm run build、cargo test --offline --locked（13 项）、严格 Clippy、cargo build --offline --locked 已通过；既有 MSVC linker_messages 提示仍存在。
- 已执行 npm run tauri dev：Vite 1420 启动，target/debug/workbench-tauri.exe 运行，窗口“个人工作台”响应正常。运行中的开发会话保留供用户验收；启动验证不等同于真实账号在线功能已人工通过。

### 人工验收与下一步门槛

1. 网易云搜索已知可播放歌曲，选择播放；确认歌词、时长、封面与作者显示正常。
2. 同曲连续点击；暂停后恢复；切换业务页/关闭播放器面板，确认不断播、不重新加载恢复位置。
3. 自己的网易云 cookie 保存/清除：成功显示“已配置/未配置”，正常拉取歌单；失败保留输入，不关闭表单。
4. 酷狗失败保留友好提示；有准确匹配时提示网易云回退，无法匹配时不播放搜索第一条。
5. 人工确认阶段一后再实施阶段二 V9、原子索引导入与受控 asset 协议；阶段三 UI 需阶段二确认。无需重新批准总体方案。

提交前回归：npm test（61 项）、npm run build、cargo test --offline --locked（13 项）、严格 Clippy 与 cargo build --offline --locked 全部通过；仍有既有 MSVC 链接器提示。工作区根目录 PROJECT_SUMMARY.md 与 AGENTS.md 已保存，但处于本 Git 仓库之外；本提案与项目 AGENTS.md 随代码提交。

## 当前事实与范围

### 播放器生命周期紧急修复（功能开发暂停，待人工重启验收）

- 修复前阶段一代码已提交为 `0c00889`，可作为回退检查点。P3 阶段二/三继续暂停。
- 原因：模块级 player 在 HMR 重执行时创建新 Audio，旧实例缺少销毁；原 ended 只检查 loading，旧监听没有 TrackRef/代际和暂停意图隔离。
- `playerOwner.ts` 使用 globalThis 的 Symbol 所有权槽；创建新引擎前先 dispose 旧 owner。PlayerEngine 构造器改为 private，经 create() 取得所有权。import.meta.hot.dispose 释放旧 owner，迟到的旧 dispose 不删除新 owner。
- dispose 幂等：请求失效、移除全部媒体监听、pause、removeAttribute('src')、load() 释放媒体、解除账号订阅和 UI 订阅；已销毁引擎不能再播放或切歌，迟到 play 成功会再次停止旧媒体。
- 每次加载新曲先停止和释放旧媒体，并递增 mediaGeneration；事件闭包绑定歌曲 key、代际、src/currentSrc。时间、错误、play/pause 与 ended 都过滤旧回调，同一曲和暂停恢复仍复用有效媒体。
- 自动续播要求当前歌曲身份、真实 audio.ended、用户播放意图、已成功开始播放及非加载状态；显式暂停立即撤销续播，自然结束时的 paused=true 不被误判为用户暂停。重复 ended 不重复推进，极短音频在 play Promise 未完成时自然结束也会正确收敛。
- UI 的 playing 在操作和媒体事件后从 audio.paused/ended 同步；迟到 play 事件不能推翻显式暂停。普通切页/关闭面板仍只清理 UI，不调用 dispose。
- 新增 playerLifecycle.test.ts 的 13 项回归：切歌立即释放、旧回调失效、暂停后 ended 不续播、自然结束一次推进、极短音频结束、外部暂停、迟到媒体事件、反复切歌监听计数、完整幂等销毁、迟到 URL/play、模块重执行替换及旧 owner 迟到释放。
- 原 72 项前端测试及断言保留；Audio 夹具补齐 removeAttribute/load/ended/error 真实语义，并在测试结束 dispose，避免全局所有权跨用例泄露。当前前端 14 文件/85 项与 Rust 13 项全部通过，npm run build、严格 Clippy、cargo build 通过。仍有既有 MSVC linker_messages 提示。
- 已运行 npm run tauri dev；另在该 Vite 开发服务器上用无头 Edge 的真实 HTMLAudio 和静音 WAV Blob 做三轮切歌/暂停/恢复、自然结束及模块重执行检查，替换后活跃 Audio 数为 1。该检查是原生浏览器媒体状态验证，不是 WebView2 真实网易云音源听感验收。
- 用户将完整关闭终端和开发窗口、重新 npm run tauri dev 后做最终人工验收；首次重启清除修复前未登记的旧孤儿 Audio。原始 bug 不应标记为已人工通过。
- 临时 Edge 配置目录的递归清理被自动审批检查拒绝（blocked by policy，无具体原因），保留 `%USERPROFILE%\AppData\Local\Temp\wb-player-smoke-zkgLyR`；不影响项目代码/测试。

- 用户实测 music_play_url 返回“酷狗直链解析失败或超时，建议换网易云源”。这表明现有接口没有在预算内给出可用直链，单凭此响应不能区分版权、签名、风控或网络原因。
- 停止投入酷狗 VIP/高级接口逆向。保留旧接口尽力解析、单接口 2 秒/总预算 5 秒、现有友好提示和网易云回退；旧签名处标记 TODO。
- 优先保证网易云搜索、播放、歌词、cookie 与歌单体验；不承诺无权限账号可播放 VIP 内容。
- 本地音乐当前使用浏览器 File.name 与会话内 Blob URL，重启丢失，不能直接把这些 URL 写入数据库。
- 当前回归基线为前端 61 项（包含原 47 项）、Rust 13 项（包含原 10 项）。保留播放器单例、取消与过期过滤、分区订阅、连接池、真实事务和发布门禁。

## 数据模型

统一歌曲引用采用判别联合：

```ts
type SourceId = "netease" | "kugou" | "local";
type TrackRef =
  | { source: "netease" | "kugou"; sourceTrackId: string }
  | { source: "local"; libraryTrackId: string };

interface Track {
  ref: TrackRef;
  title: string;
  artists: string[];
  album?: string;
  durationMs: number | null;
  coverUrl?: string;
  access: "unknown" | "public" | "account_required" | "unavailable";
}

interface PlaybackResource {
  requestedRef: TrackRef;
  resolvedTrack: Track;
  url: string;
  expiresAt?: number;
  notice?: string;
}
```

- 在线唯一标识是 source + sourceTrackId，本地使用独立 UUID，不能用文件名做 ID。
- requestedRef 与 resolvedTrack 分离：跨源回退的歌词、封面和来源使用实际歌曲，队列仍能识别原请求。上线适配器时先桥接旧 Song，逐步替换调用点。
- 播放 URL 是运行时资源。在线签名直链仍仅内存缓存；本地地址播放前根据数据库路径生成。cookie 继续保存在现有后端配置文件，不进入歌曲表或日志。
- access 表示已知访问要求，unknown 不等于保证可播；存在 cookie 不等于已验证登录或具有会员权限。

SQLite 仅追加 V9，保留 V1–V8 的 SQL、描述及顺序：

| 表 | 核心字段与约束 |
| --- | --- |
| music_library_root | id UUID 主键、canonical_path、path_key UNIQUE、recursive、enabled、created_at、last_scan_at |
| music_local_track | id UUID 主键、canonical_path、path_key UNIQUE、title、artists_json、album、duration_ms 可空、file_size、mtime、availability、added_at、last_seen_at、lyric_path 可空 |
| music_library_membership | root_id + track_id 联合主键、外键；支持目录重叠，单曲只索引一次 |

- 单文件导入允许 track 没有目录成员；目录移除仅解除成员关系，显式“从曲库移除”才删除索引，不删除硬盘文件。
- path_key 基于后端规范化路径与实际文件系统规则；覆盖 Windows 盘符、分隔符、大小写与符号链接，不盲目对全部路径小写化。
- 首版 availability 为 available / missing / unreadable；容器扩展名不保证 WebView 解码支持，真实播放错误单独显示。缺失文件保留条目便于重新定位。
- 同路径重复扫描保留 UUID；文件移动/改名首版通过用户“重新定位”保持 UUID，不对整库计算内容 hash 或猜测同名文件。
- 持久化范围先做曲库索引和目录。收藏、持久化队列、自动监听目录及自动下载不纳入首版；重启恢复曲库，不自动播放。

## 接口与职责

以下接口中的 SearchPage、LyricResult、AccountStatus 为规范化 DTO：分别包含 items/nextCursor，available/none/unsupported 与 LRC，unconfigured/configured/verified/expired/unsupported 状态。账号未经在线校验只能标为 configured。

```ts
interface RequestContext {
  operationId: string;
  signal: AbortSignal;
}
type Capability = "supported" | "best_effort" | "unsupported";

interface MusicSourceAdapter {
  id: SourceId;
  capabilities: {
    search: Capability;
    playback: Capability;
    lyrics: Capability;
    account: Capability;
    playlists: Capability;
  };
  search(query: string, ctx: RequestContext): Promise<SearchPage>;
  resolvePlayback(ref: TrackRef, ctx: RequestContext): Promise<PlaybackResource>;
  lyrics(ref: TrackRef, ctx: RequestContext): Promise<LyricResult>;
  accountStatus(ctx: RequestContext): Promise<AccountStatus>;
  saveAccount(cookie: string, ctx: RequestContext): Promise<void>;
  clearAccount(ctx: RequestContext): Promise<void>;
}
```

- 前端 `src/lib/music/types.ts` 定义模型；`adapters/netease.ts`、`kugou.ts`、`local.ts` 封装已有 IPC；`service.ts` 注册适配器并统一同曲合并、缓存、账号代际失效和回退策略。歌单操作通过可选能力子接口，unsupported 不请求网络。
- `player.ts` 保留唯一 Audio、队列、暂停/恢复、播放尝试过滤和媒体事件；移出平台分支与跨源搜索。迁移缓存/合并时只保留一份状态，避免引擎与 service 双重取消或双重缓存。
- RequestContext 是前端上下文，AbortSignal 不直接序列化进 IPC；桥接现有 RequestScope，为每个 IPC 子请求分配独立 request_id，保持窗口隔离和先失效再取消的顺序。
- 后端音乐模块按 netease/kugou/http/account 分职责拆分，现有 music_* IPC 保持兼容包装；本地库新增独立 library.rs 与其注册命令。后端不再重复实现一套跨源回退。
- 统一错误分类：unsupported、unavailable、timeout、auth_required、cancelled、network、file_missing、permission、storage。适配器内部保留原因，界面显示友好文案；取消不显示失败。账号落盘属于提交操作，取消/卸载不能假装回滚已成功写入，成功后始终使缓存失效。
- 网易云支持搜索/播放/歌词/账号/歌单；酷狗播放 best_effort，歌词与歌单首版 unsupported，cookie 仅表示已有配置能力；本地支持索引搜索/播放/同名 LRC，账号及在线歌单 unsupported。
- 酷狗回退只接受歌名、作者和版本信息足够匹配的候选。没有可靠匹配就显示原提示，不再无条件播放搜索第一条；成功时明确显示网易云实际来源。

## 本地曲库流程

1. 使用原生文件/目录选择器取得真实路径；允许用户取消选择。后端验证所选文件与目录，登记导入任务和请求 ID。
2. 后台扫描、增量读取元数据；没有标签使用文件名，未知时长为 null。进度携带任务 ID，组件卸载清理监听。避免主线程读取全量音频或生成 Base64。
3. 先暂存扫描结果，再复用 SQL 插件的现有 SQLite pool，在真实事务中合并索引。首版整个导入任务原子提交；大目录需要分批暂存时，正式库与失踪标记仍在最终事务一次提交。
4. 取消、扫描目录失败或数据库写入失败保持旧索引；仅完整成功的扫描更新 last_scan_at 并标记未出现的旧条目 missing。单文件缺失与整体扫描失败要区分。
5. `library_resolve_playback(track_id)` 仅解析已登记条目，校验文件存在/可读，按文件动态授权 asset scope，生成 WebView 可用 URL。原生 Audio 读取媒体，不经过整文件 Buffer IPC；验收 seek/Range、中文和空格路径。
6. 重启后恢复数据库索引并重新验证路径，运行时重建所需授权。移除文件索引后撤销对应运行时授权；保持当前已播放音频行为明确。

需要在获准实施后增加 dialog 插件与最小选择权限、Tauri protocol-asset feature / assetProtocol 配置。不能只调用 convertFileSrc 而漏配权限，不能开放全盘通配 scope；当前 csp:null 保留。

技术依据：Tauri 官方 [convertFileSrc 文档](https://v2.tauri.app/reference/javascript/api/namespacecore/#convertfilesrc) 要求启用 asset protocol 并设置文件 scope；[AppHandle 文档](https://docs.rs/tauri/latest/tauri/struct.AppHandle.html#method.asset_protocol_scope) 说明运行时 scope 依赖 protocol-asset feature。实施时按本项目锁定版本核验 API。

## 实施顺序与验收

1. 先适配层与网易云兼容桥接：保留现有 IPC 和 UI；验证能力声明、DTO 映射、取消、缓存账号失效、同曲合并、准确回退。
2. 再 V9 本地索引与导入：验证从 V8 升级不改旧业务数据、重启恢复、重复导入、同名不同路径、目录重叠、扫描取消/事务失败保留原库、移除索引不删除文件。
3. 最后本地播放和界面接入：验证文件缺失/权限错误、中文/空格路径、seek、歌词、副作用清理、切页/关面板不断播及高频进度不重绘整面板。
4. 每步相关测试通过；最终 npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked 全部通过。
5. 保留前端 61 / Rust 13 基线和发布失败阻断测试。原生 WebView 本地播放与真实网易云账号需单独人工验收，模拟测试不能替代。不给“所有音源均秒播/可播”的承诺。
