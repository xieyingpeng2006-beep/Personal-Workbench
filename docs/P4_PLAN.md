# P4 系统集成与体验优化

> **当前状态（2026-10-11）：P4.5 已完成，用户已确认全部验收通过；验收提交8735974，npm run release成功生成34.27 MiB的Windows x64 NSIS安装包。P4.1–P4.4已实现成果纳入当前交付。以下为按实施时间保留的过程记录，旧“待验收/未实施/暂停/未打包”及撤回方案不能覆盖此状态。**
>
> 全部项目功能清单见 PROJECT_SUMMARY.md 1.1 和 AGENTS.md 第零节；最终 P4.5 技术边界/验证/正式 release 记录见 PROJECT_SUMMARY.md 7.32 与 AGENTS.md 第四十一节。液态玻璃限侧栏与胶囊，背景不占位且无全局蒙层，歌词透明，品牌图标及M3U/M3U8歌单保留。最后两处歌名阴影框/亮色空队列文字修复已验收，不开启新阶段。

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
- 初始实现后续已保存为 `bb09bdc` 检查点；未生成安装包。以下人工验收完成前不将 P4.1 标为验收通过。

### 人工验收

1. 播放本地曲目并 seek 后点击窗口右上角关闭：窗口隐藏、音乐继续；左键托盘恢复，进度连续。
2. 右键托盘检查显示/隐藏、播放/暂停、上一首/下一首、退出；从最小化状态恢复时应显示、取消最小化并聚焦。
3. 前端暂停/恢复时托盘文字同步；从托盘暂停/恢复时前端同步，恢复不重新解析或重置进度；空队列播放项禁用。
4. 切换其他程序或隐藏/最小化工作台，用实体媒体键切换播放/暂停和上下首；一次按键只执行一次，音源队列保持隔离。
5. 加载中点击取消加载，迟到网络结果不得续播；不可播曲目显示原错误，托盘不得误报正在播放。
6. 开关播放器、切页及开发 HMR 后不重复控制、不出现第二个 Audio；HMR 仍按 P3 契约停止旧 Audio、只保留纯队列，不自动续播。
7. 从托盘退出后进程消失、音频停止；重新启动仍能注册媒体键。亮/暗主题均可验收，原生托盘菜单外观由系统管理。

## P4.1 普通键盘与焦点修复（2026-10-09，待人工复验）

用户确认第一阶段基本通过，报告按钮聚焦后空格/左右方向键首击无效和焦点异常；批准先检查点、独立键盘层、焦点、输入例外、回归验证的顺序实施。

- 修复前检查点 `bb09bdc` 保存全部初始 P4.1 实现；仓库外文档备份在工作区 `.codex-checkpoints/p4-keyboard/`。
- 代码确认 Rust 仅注册 MediaPlayPause/MediaTrackNext/MediaTrackPrevious，没有注册 Space/Arrow；前端此前没有普通播放器按键监听。真实 WebView2 修复前复现：聚焦“列表”按钮后 Space 打开队列而不改变播放，ArrowRight 不切歌。已证实缺失普通键盘映射及按钮默认行为，不能把用户全部现象归因为 Rust 延迟或宣称已复现所有焦点跳转。
- 新增 `playerKeyboard.ts` 和 `usePlayerKeyboard.ts`，在 MusicPlayer 稳定根节点挂载。仅面板打开时，以非 passive 的 window capture keydown/keyup 接管无修饰 Space/ArrowLeft/ArrowRight，先 preventDefault/stopPropagation，再同步调用既有 player.toggle/prev/next；不走 Rust IPC，不处理 Media*，不创建/销毁 Audio。
- 按键集合防止自动重复；只对已接管的 keyup 阻断且不再执行。窗口失焦清理集合，防止丢失释放后吞下一次按键。整个处理无 focus/blur 操作，保持 activeElement；保留 Tab/Enter 和可见焦点提示。
- 根据事件目标、activeElement、composedPath 豁免所有 input（含密码、搜索、range）、textarea/select、contenteditable/继承编辑区域、ARIA 文本/滑块/组合框和 dialog。保留文本空格、光标移动和滑块 seek/音量。IME、229及Ctrl/Alt/Meta/Shift不接管；搜索 Enter 沿用现有搜索。
- 全局 Symbol 唯一键盘 owner 与幂等 dispose，替换时清理旧监听；旧 dispose 不得删除新 owner。模块 HMR 仅清理自己创建的 owner，普通面板开关只释放键盘监听，音乐继续。
- 保留171/89，新增24项前端：最新前端18文件/195项、Rust89项；npm test/build、Cargo offline/locked 顺序 test/严格Clippy/build全通过，既有MSVC链接器提示保留。回归覆盖首次按键/捕获阻断/按钮聚焦/空白焦点/keyup/长按/窗口blur/输入与shadow root/IME/修饰键/面板开关/StrictMode/模块替换与迟到旧dispose，真实组件仍单Audio并保留seek。
- 修复通过开发HMR已加载到现有 `npm run tauri dev`。CDP只读确认window上恰好各一份非passive捕获keydown/keyup监听。后续检测到用户本地队列45首且正在播放，可复用 `scripts/player-keyboard-dev-smoke.mjs` 按空闲保护拒绝运行，未替换队列或发送按键；不得将修复后的原生默认行为/实际HMR输入场景记为通过。脚本已语法检查，只有空队列且无src才可测试亮暗主题、真实CDP键盘默认动作、搜索输入/滑块、关开面板和触发实际Vite模块HMR；只使用自己的静音会话Blob，不修改数据库/账号。临时CDP19224仅本次进程参数，不写配置。
- 开发窗口与用户播放保留，等待人工复验；本轮键盘修复尚未提交，未生成安装包。

人工复验重点：点击列表/上下首/循环等按钮或播放器空白后，第一次空格即切换播放，左右方向键各切一首且焦点不跳；长按不重复切换，松键不二次操作。搜索框内能输入“Good Things”并正常移动光标，滑块箭头保持seek/音量；关闭面板后普通键恢复默认，重新打开/HMR不重复执行，托盘状态继续跟随同一播放器。


## P4.2 本地曲库体验增强（2026-10-09，已实施，待人工验收）

- 用户批准SQLite-only元数据编辑、人工编辑标记、路径/大小/修改时间去重方案，按单曲操作→元数据编辑→播放器同步→去重统计→回归验证实施。检查点dbd90c5（基于13f2b69）；仓库外PROJECT_SUMMARY.md/AGENTS.md备份在工作区.codex-checkpoints/p4-2-20261009/。
- 单曲操作按钮提供“在文件夹中打开”“详情/编辑”“移除曲目”。library_reveal_track仅接收trackId，从数据库读取并复用asset::readable验证最终规范路径和普通可读文件，再调用现有opener定位；不新增任意路径IPC或前端文件权限。动作容器阻断click/doubleClick冒泡，避免误触行播放。移除复用原事务、asset授权撤销和player.removeLocalTrack，不删除硬盘文件。
- V10仅追加music_local_track.metadata_edited（0/1，旧记录默认0），V1–V9 SQL/描述/顺序保持；原迁移断言保留并独立补测V10。library_update_metadata在LibraryState.mutation锁内用真实事务写标题/歌手JSON/专辑及标记，提交后返回完整记录；标题非空、长度/控制字符/歌手数量校验，trim、歌手去空去重、空专辑为NULL。后续重扫保护人工修改的三个字段，继续更新时长、文件属性、可用性、LRC和目录关联。仅写SQLite，不写ID3或其他音频标签。
- 编辑成功才刷新列表/搜索/本地队列及当前显示；即使面板卸载也同步持久播放器。player.updateLocalTrackMetadata只改元数据/歌词作用域，不改唯一Audio、src、seek、媒体代际或暂停/播放意图；映射覆盖迟到的旧播放解析信息，旧歌词请求取消后不得覆盖新结果。在线曲目和会话Blob保持原样，HMR仅移交纯队列且不自动续播。
- LibraryDialog通过portal在播放器上方呈现，聚焦编辑框、Tab循环、Escape取消、关闭恢复原焦点；保存期间禁止重复提交/取消，焦点保留dialog容器。沿用P4.1的dialog/input/textarea/IME豁免，不注册额外播放器键盘监听。
- ImportResult保留root_id/track_count/persisted并增加added_count/updated_count/duplicate_count。同规范路径+大小+毫秒mtime相同计重复，属性变化计更新，新路径计新增；不同路径的相同内容不合并。重复跳过新记录创建，但仍处理目录关联、失联恢复、扫描标签和LRC，保留UUID/added_at；全部统计与合并在同一真实事务内完成，仅提交成功后显示“检测到 X 首重复歌曲，已自动跳过”。取消/失败不弹成功提示。
- 保留195项前端/89项Rust，新增14/8；最新前端19文件/209项、Rust97项。npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked全部通过；既有MSVC linker_messages保留。未新增Cargo/npm依赖，tauri.conf.json、capabilities、两个lockfile和受控asset范围保持。
- npm run tauri dev已启动并保留。scripts/library-experience-dev-smoke.mjs真实WebView2验证临时中文/空格路径WAV/LRC、SQLite编辑/多歌手、重扫保留、重复弹窗、真实CDP Space/左右键输入、单Audio/seek/暂停、亮暗主题样式及移除保留文件全部通过；只清理自身数据库条目/目录和临时文件，无wb-library-experience-*残留，账号和原有曲目未改。localhost CDP19225仅本次进程参数，不写项目配置。Explorer实际选中文件、用户曲目操作和视觉/听感最终验收留给用户。本轮实现未提交、未生成安装包。

人工验收：打开播放器→本地曲库，编辑一首歌的三个字段并重新扫描/重启确认保留；播放或暂停后编辑，确认进度/状态稳定；编辑和搜索中输入空格/移动光标不触发播放；重复导入确认提示数量；点击定位确认Explorer选中文件；移除后确认索引/队列消失而硬盘文件保留。不同路径副本允许独立登记。


## P4.2 跨路径元数据去重修复（2026-10-09，待人工复验）

- 用户复现复制并改名的MP3跨路径重复入库，授权直接优化；修复前检查点3c266cf保存全部初版P4.2，仓库外文档备份在工作区.codex-checkpoints/p4-2-dedup-20261009/。初版“不同路径副本允许独立登记”仅为历史规则，本节优先。
- 新增library/dedup.rs，真实导入事务内预建已有曲目特征索引，并加入本批已成功新增的曲目。仅新路径检查标题、歌手集合、精确毫秒时长、专辑完全一致；歌手trim/去空/排序去重，标题/专辑trim且区分大小写，空专辑视为同类。缺少标题、有效歌手或正时长不猜测跨路径重复，沿用路径判断；专辑不同或时长不同（含1ms）允许共存。
- 同目录改名、不同目录导入以及同批首次导入均去重；先为本次扫描中已登记的原路径建立特征，避免“(1)”排序在原文件前时占用原记录。人工修改过元数据时同时利用本次原文件扫描标签识别副本，不覆盖人工编辑。其他目录的候选原记录需仍指向规范可读文件；失联原文件不阻止其唯一存活副本导入。
- 命中副本只增加duplicate_count并继续进度/取消检查，不创建曲目、目录映射或asset授权，不改原曲目UUID/路径/人工字段，不删除硬盘文件。旧路径仍按原流程更新状态、LRC和关联。已有重复数据库记录不自动清理；复测先“从曲库移除”旧副本记录，再扫描其现有文件。
- 沿用提交成功后“检测到 X 首重复歌曲，已自动跳过”的弹窗；失败/取消保留原数据库且不显示成功。统计仍包含同路径未变的已登记项，因此重扫数量可包含原曲目和副本。
- 保留209/97，新增1项前端和5项Rust回归，最新前端19文件/210项、Rust102项；完整npm test/build、Cargo offline/locked顺序test、严格Clippy、build均通过，保留既有MSVC linker_messages。无新依赖、迁移或权限变化，播放器和ID3写入策略保持。
- npm run tauri dev原窗口经后端热编译已加载修复并保留。scripts/library-dedup-dev-smoke.mjs真实WebView2使用自建带RIFF标签的WAV验证改名副本跳过、原UUID稳定、不同专辑/时长共存及重扫成功弹窗；临时数据库条目和wb-library-dedup-*目录全部清理，原有曲库/账号未改。MP3复制实际听感/UI由用户复验；本轮修复未提交、未打包。


## P4.3 专辑封面与 Windows SMTC（2026-10-09，已实施，待人工验收）

- 用户确认 P4.1/P4.2 全部验收通过，并批准 V11→封面提取/持久化→编辑与异步 UI→SMTC 的实施顺序。实施前检查点 82bb611，基于 P4.2 验收提交 509e094；根文档备份在工作区 .codex-checkpoints/p4-3-20261009/。本轮未提交实现、未生成安装包。
- V11 只追加 music_local_track.cover_key（可空）、cover_source（none/embedded/sidecar/manual）、cover_edited（0/1）。V1–V10 保持；图片以 UUID.png 存在 app_local_data_dir/library-covers，数据库存相对标识，URL运行时生成。封面人工标记与 metadata_edited 独立；只换封面且标签未变不设置标签人工保护，重扫保护手动封面。旧记录初始无封面，需点击“重新扫描”提取。
- 新 library/covers.rs 复用 Lofty 0.25.4，独立封面解析与原标签严格解析分开。顺序为人工保护→内嵌 CoverFront→其他有效内嵌图片→同名 jpg/jpeg/png→cover→folder（ASCII大小写兼容，同优先级歧义不猜测）。每目录建立图片索引，只读取同目录普通图片，不跟随链接/reparse point；损坏/不支持/超限候选累计警告后尝试下一候选，无图回默认黑胶，不把音频导入伪装失败。
- 新 image 0.25.10，仅启用 jpeg/png；输入10 MiB、1600万像素，解码资源限制，缩略图最长边512px；单批暂存输出上限256 MiB。后台逐首处理/检查取消，音频stat在合并前再次复核。批量提取和手动图片解码在曲库写入锁外完成，避免阻塞切歌；活动暂存登记与回收互斥，防止并发清理误删待提交图片，失败自动清理。新文件先同目录临时写入/sync/rename，再真实SQLite事务提交引用；Staged所有权在失败/取消时清理新文件，提交后按DB及有效待保存token回收无引用文件，异常清理可见且不反转已提交成功。崩溃遗留由曲库读取/操作时回收；数据库与文件系统不是跨资源事务。
- library_pick_cover 使用Rust原生chooser，trackId绑定窗口/曲目生成随机临时token，16项上限/1小时有效期；前端只能提交token，不能传任意图片路径落盘。取消/替换/卸载通过library_discard_cover清理；保存沿用library_update_metadata，标题/歌手/专辑和封面在一个事务提交，失败保留输入、预览与旧记录，成功后才提示。原LibraryDialog焦点、键盘豁免、busy和提交后卸载同步保持。
- library_resolve_cover 通过DB trackId解析并动态授权确切图片，asset授权键增加资源种类，音频和封面不会互相覆盖；移除曲目统一撤销。asset handler新增image/png MIME，核心scope与可撤销登记双重校验保持，scope=[]、CSP和前端capabilities不扩大。P4.2元数据去重指纹/版本边界不加入封面。
- player.coverUrl/独立coverRequests与媒体代际控制异步解析，切歌/停止/dispose过滤旧结果，封面请求不加入音频启动Promise；解析成功同步本地Song.pic，经现有Track.coverUrl映射统一显示。CoverImage独立预加载/decode，180ms淡入（尊重reduced-motion），无图/坏图保留黑胶默认样式，替换/卸载解绑图片回调。重扫成功/手动保存刷新当前封面，不改变唯一Audio/src/seek/暂停意图；只换封面不重读歌词。保留全局HMR owner、纯队列移交及不自动续播契约。
- 新Windows专用直接依赖windows 0.62.2，与Tauri HWND版本一致（0.61.3存在跨版本类型冲突，已纠正）；原生GetForWindow获取SMTC，不创建第二播放器。SystemControls复用session/version及串行IPC桥，新增独立system_media_metadata快速提交文字，后台处理缩略图；只有元数据/封面变化才发送，进度通知不产生额外媒体IPC。本地缩略图由Rust按DB读取本地文件，通过StorageFile/CreateFromFile交给Windows，不传asset URL。
- SMTC成功时不注册Media*全局快捷键，ButtonPressed统一路由到原单例；失败时保留P4.1逐项注册回退。Play/Pause为幂等明确操作，上下首仍原队列，托盘与普通空格/箭头保持。后台封面任务AbortHandle取消+session/version过滤，替换、断开、退出清理订阅/任务/临时图片；在线图片使用共享独立HTTP客户端、HTTPS音乐图片域名校验、禁止重定向、5秒总预算和图片大小限制，无Cookie/签名URL日志。在线临时图在app_cache_dir/system-covers并自动回收。
- 完整验证：保留原210/102，新增11项前端和14项Rust，最新前端20文件/221项、Rust116项；npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked全部通过。既有MSVC linker_messages保留。沙箱临时目录ENOENT及OUT_DIR/路径规范化问题通过完整权限运行验证解决，未删除锁文件或放宽lint。
- npm run tauri dev 已启动并保留。scripts/artwork-dev-smoke.mjs 使用自建临时中文WAV/PNG/LRC验证实际V11字段、512px受控图片decode、无封面none、真实Audio readyState=4、seek/暂停、重扫刷新全部通过。scripts/system-media-inspect.ps1只读确认Windows中本应用会话及标题/Paused同步；首次缩略图流观测有PowerShell COM投影尺寸问题，修正后用户已切回自己的无封面旧曲目，未把系统封面字节/原生视觉或实体媒体键验证记为完整通过。
- 检测到用户真实播放后停止界面操作，后续只读确认用户local播放readyState=4且SMTC文字/Playing同步；只清理本次曲库条目、目录、临时文件和观察监听，保留用户当前播放、队列、账号与原有曲库。localhost CDP19226只在本次进程参数，不写项目配置。最终并发保护补测后Rust为116项，完整test/严格Clippy/build再次通过，开发窗口已重启加载最终后端；新一轮原生自动测试在创建临时数据前检测到用户播放并安全跳过，只读确认新进程响应及SMTC当前曲名/Playing同步。

人工验收：先对原曲库“重新扫描”补齐旧记录封面；检查带MP3内嵌封面/同名或cover/folder图片/无图片的显示；编辑弹窗更换封面，保存、重扫、重启后保留，取消/坏图保持旧值；播放/暂停/seek时更换封面无跳进度，快速切歌无旧图覆盖；亮暗主题、最小化/托盘、Windows媒体面板缩略图及后台实体媒体键一次只执行一次。Windows是否在音量浮层显示媒体卡由系统版本决定。

## P4.4 布局第一步与全屏视觉修复（2026-10-09，待人工验收）

- P4.3已由用户确认验收并提交0e49a39；此前待验收描述为历史。P4.4用户批准四步顺序，但每一步需完整检查、tauri dev人工验收后再进入下一步。本轮仅第一步，V12/歌词增强、歌单/M3U与黑胶/唱针/骨架屏后续步骤尚未实施。
- 第一轮前检查点3c0cfb3；用户报告全屏歌词偏移/裁切及播放条通栏，按“先分析、确认后修改”保存当前布局检查点1d266ca后修复。根文档备份在.codex-checkpoints/p4-4-step1-20261009/。本轮修复尚未提交、未打包。
- 严格保留六入口及顺序：工作台、常用应用、应用、Agent、设置、音乐播放器。工作台子项原顺序、常用收藏、应用分类→具体应用三级关系保持；80px主轨/200px辅助轨，各组和分类展开状态独立，窄窗口优先收起辅助轨。保留铅笔、新增/修改/收藏/删除，补充上下排序并持久化同一应用列表，编辑保留star标记。
- 新styles/ui.css在App.css后导入，统一深海蓝玻璃/24px侧栏、抽屉和弹窗；MusicDrawer单一queue/playlists状态互斥，Escape/关闭恢复触发焦点，关闭/切换取消歌单请求。当前“我的歌单”仍为既有网易云歌单，本地歌单待后续实现。
- 全屏播放器portal覆盖整个窗口，不重复扣侧栏宽度；内容最大1440px，唱片/歌词用minmax网格，歌词最大720px、居中、左右24–32px安全空间、长句换行且行不压缩，高亮放大不横向裁切。抽屉展开才预留实际响应式宽度。MusicLyrics的解析/滚动/点击seek/高亮选择逻辑保持。
- 用户追加“把全屏胶囊的改变运用到全局”：普通/全屏底部控制栏和收起后的全局播放岛共用760px最大宽度、999px胶囊圆角、40px底部留白、玻璃高光/阴影；侧栏/抽屉保持24px。ResizeObserver测量控制栏真实高度，抽屉底部按高度+40px+12px避让；全局播放岛内容避让为实际高度+40px+16px。不要再用通栏24px规则覆盖胶囊。
- 保留全部221/116，新增10项前端布局/层级/编辑排序/互斥/迟到歌单/测量/全屏/单Audio回归，当前前端21文件/231项、Rust116项。完整npm test（maxWorkers=4）、npm run build及Cargo offline/locked顺序test/严格Clippy/build通过，既有MSVC链接器提示保留。
- scripts/layout-browser-smoke.mjs使用独立Edge和加载前模拟IPC，不访问用户数据库/账号；真实HTMLAudio验证暂停seek/重开同一Audio，亮暗400–1920px、正常/全屏/全局胶囊几何、长中文/连续英文高亮换行边界与抽屉避让。先复现960px通栏928px/底距16px、歌词左对齐/横向溢出，再验证修复。不是原生账户端到端验收。
- npm run tauri dev保留；此前开发进程已退出，本次重启使用独立WEBVIEW2_USER_DATA_FOLDER及临时CDP19227环境变量，未写项目配置。只读发现用户47首local队列，停止原生界面自动操作，保留队列与播放。scripts/layout-dev-smoke.mjs read只读可用，verify需完全空闲。本轮修复最终视觉由用户人工验收，未经确认不推进第二步。

### P4.4 胶囊玻璃材质续修（2026-10-09）

- 用户要求继续恢复参考图的原玻璃质感与高斯阴影；本轮只调整CSS材质。移除胶囊82%不透明蓝色渐变，普通/全屏/全局胶囊均恢复rgba(255,255,255,.07)、blur(30px) saturate(180%)、16%白色边框、25%内侧高光与0 18px 50px rgba(0,0,0,.5)柔和外阴影；播放按钮恢复柔白暖色光晕。亮主题全局胶囊采用深色文字/轨道，保持清透背景上的可读性；reduce-transparency偏好保持。
- 760px最大宽度、999px圆角、居中/40px底距、抽屉/播放岛测量避让与全屏长句修复保持。未修改播放引擎、歌词逻辑、数据库、IPC、依赖或权限；仍处第一步人工验收，不能进入V12/歌词增强或歌单/M3U。
- 本轮npm test（231）及npm run build通过；浏览器验证增加三种胶囊实际透明底/无渐变、30px模糊、内高光/50px阴影及亮暗全局文字检查，沿用长句/抽屉/单Audio回归。独立Vite验证可通过WB_LAYOUT_URL指定端口1421，IPC模拟，不操作用户数据；原生开发窗口开关不影响此验证服务。
- 修改前CSS和烟测脚本已备份到.codex-checkpoints/p4-4-step1-20261009/ui-before-glass-restore.css与layout-before-glass-restore.mjs；上一轮完整Rust116/严格Clippy/build通过，本轮后端未变化。最终材质由用户在tauri dev人工验收，不将截图相似度宣称完全一致。


## P4.4 第二步：V12 与歌词体验（2026-10-09，待人工验收）

- 用户确认将退出全屏按钮移到左上角后继续其他任务；第一步已验收并保存检查点d4d8def。本轮仅实施已批准第二步；第三步本地歌单/M3U、第四步黑胶/唱针/封面骨架屏仍待逐步推进。第一步历史“不能进入第二步”限制已被本次授权取代。
- V12追加playlists、playlist_tracks、music_lyric_cache、music_lyric_overrides，V1–V11 SQL不变。歌单项保留快照和本地路径，删除曲库记录SET NULL、删除歌单CASCADE；仅建表，尚无本地歌单操作界面。迁移前已用sqlite3.backup生成一致性备份并确认integrity_check=ok：工作区.codex-checkpoints/p4-4-step1-20261009/workbench-before-v12.db；不可将旧数据库直接覆盖运行中数据库。
- 歌词优先级为手动绑定→本地同名LRC/原音源→SQLite自动缓存→网易云唯一候选。网易云原歌词明确none才按歌名+歌手补充搜索；继续校验歌手、版本、时长及歧义，网络/权限/读取错误保持分类。酷狗跨源播放的人工绑定保存到原请求TrackRef，刷新使用已解析音源，不改变音频身份。
- 自动缓存7天、64项、单项128000字符、正文总量1000000字符；SQLite写入与淘汰在真实单事务中完成。账号成功提交清理自动缓存并递增数据库代际，旧账号结果不能重新写入；清理失败保留wb_lyric_cache_reset_pending，后续缓存读取前重试。手动绑定不随账号重置删除；空结果/错误不持久化。旧wb_local_lyric_cache_v1逐曲验证迁移，原到期时间保持，SQLite确认写入成功后才移除旧条目。
- 在线/本地共用“重新加载歌词”和“匹配 / 导入歌词”。手动搜索→候选预览→明确使用，原生Rust对话框读取UTF-8/BOM、UTF-16 BOM、GBK普通LRC（1MiB/128000字符上限），预览后才提交；恢复自动匹配仅删除目标绑定。失败保留原歌词/预览，保存期间切歌或关闭面板不能刷新新歌；显式提交不能假取消。不新增通用文件权限或任意路径读取IPC。
- LRC过滤空字符串和纯.../…占位，正文省略号保留，间奏沿用前句高亮。稳定字号+transform/透明度过渡避免排版跳动；容器scrollTop用360ms动画，手动滚动暂停2.5秒后恢复，切行/切歌/卸载取消旧动画，窗口变化重新定位，尊重reduced-motion。不使用scrollIntoView，不修改唯一Audio/src/seek/队列/暂停意图/HMR所有权。
- 用户追加去掉进入播放器后的最右侧滚动条：播放器可见时用CSS :has锁定html/body外层滚动，舞台隐藏滚动条但保留窄窗口内部滚动；收起播放器自动恢复页面滚动，歌词/队列/曲库内部滚动保持。浏览器验收增加实际computed style和关闭恢复断言，未改播放逻辑。
- 保留原231/116（含221/116），新增17项前端、9项Rust，当前23文件/248项前端、125项Rust。npm test -- --maxWorkers=4、npm run build、Cargo offline/locked完整test/严格Clippy/build通过，既有MSVC linker_messages保留。旧V11版本断言定位第11项以允许追加V12，旧业务/迁移断言保持。未新增依赖、修改lockfiles或扩大asset/capabilities。
- scripts/layout-browser-smoke.mjs增加退出全屏左上角检查，亮暗400–1920px、歌词长句、玻璃胶囊、抽屉避让和单Audio浏览器验证通过。scripts/lyrics-dev-smoke.mjs在真实tauri dev WebView验证实际V12/FK、缓存、绑定、恢复、非法输入保留及旧代际拒绝，仅创建/清理UUID测试行，不改变播放/队列/账号/曲库。只读发现47首local队列且正在播放，停止原生界面操作；npm run tauri dev保留，第二步等待用户人工歌词体验验收，再进入第三步。原生LRC文件选择由用户验收，编码/大小边界已有真实文件单元回归。未打包或提交第二步。


## P4.4 第三步：侧栏居中、本地歌单与 M3U（待人工验收）

- 用户要求侧栏居中后继续未完成任务，第二步保存检查点3013901并进入已批准第三步；此前“等待第二步验收”的描述已由本次继续授权取代。第四步黑胶纹理、唱针动画和封面呼吸骨架屏仍需本步人工验收后推进。
- 侧栏原先top固定、bottom受播放岛避让影响，导致上下空间不对称；改为top:50%/translateY(-50%)、最高760px，播放岛出现时按上下相同安全空间缩短高度，主轨图标组也居中。80px/200px双轨、六入口顺序、三级应用分类和铅笔/应用自定义保持。
- 基于现有V12实现本地歌单创建、重命名、确认删除、曲目移除、去重追加；“我的歌单”默认本地页签，网易云歌单保留独立页签。搜索结果、队列、曲库和歌单歌曲支持右键添加，可在一个事务内新建歌单并加入歌曲；成功后已打开的歌单抽屉即时刷新。删除歌单不删除硬盘文件；删除曲库曲目后歌单保留失效快照。
- 新playlists.rs复用SQLite pool，新增/批量添加/导入使用一个真实事务；提交前重新验证本地曲库身份和可读路径，提交期间FK覆盖并发移除，失败整批回滚，成功落盘后才更新界面。只保存TrackRef身份、元数据和本地路径快照，不保存Blob、播放直链或封面签名URL。读取使用RequestScope，卸载/切换过滤迟到结果，写入期间禁用重复动作。
- Rust原生Tauri对话框选择.m3u/.m3u8；先预览有效/失效项再确认，窗口隔离的UUID草稿15分钟过期/最多16份，取消和卸载清理。M3U8严格UTF-8，M3U兼容UTF-8/BOM、UTF-16 BOM和GBK；4MiB、10000项、单行32768字节限制。中文/空格、相对路径、file URL、Windows长路径/UNC可匹配已登记曲库；缺失/不可读/未登记项显示失效并跳过，不能擅自导入库外文件。
- 导出两格式均为UTF-8扩展M3U，按歌单顺序写EXTINF和元数据快照；本地写普通绝对路径，网易云/酷狗写稳定歌曲页面链接，不导出签名媒体地址。重新校验失效项并统计跳过，使用files.rs同目录临时文件原子替换，失败保留旧文件。稳定在线链接仅由本应用恢复身份，第三方播放器未必能直接播放网页链接；不是通用网络音频URL导入器。
- 歌单播放按所点歌曲音源筛选有效项，保留其他音源队列；跳过失效项。未更改player.ts、唯一Audio/HMR所有权、歌词高亮/滚动、seek/暂停意图。补齐LibraryDialog的select键盘焦点循环，并修复玻璃弹窗亮主题取消按钮对比度。
- 保留248/125（含221/116），新增9项前端/9项Rust：当前24文件257项前端、134项Rust。完整npm test -- --maxWorkers=4、npm run build、cargo test --offline --locked、严格Clippy和cargo build通过，既有MSVC linker_messages保留。测试覆盖真实事务失败后旧/新歌单回滚、去重顺序、失效/移除、编码/路径/UNC、非法输入和导出保留旧文件、异步迟到隔离、表单失败保持、按音源播放。
- scripts/layout-browser-smoke.mjs增加侧栏几何居中断言，沿用亮暗400–1920px、长歌词、玻璃胶囊、抽屉避让和单真实Audio验证；scripts/playlists-browser-smoke.mjs隔离模拟IPC验证亮暗抽屉/右键/创建/即时刷新/导入预览并检查截图。scripts/playlists-dev-smoke.mjs在真实tauri dev WebView2验证CRUD/去重/非法批次保持/失效跳过/原子新建及侧栏居中，仅创建清理自身UUID歌单，Audio/src和队列引用保持。原生文件对话框交互及用户真实M3U导入导出留给人工验收，解析/编码/原子文件写入有真实文件单元测试。
- npm run tauri dev保留，临时CDP19227/独立WebView profile仅当前进程环境，不写配置。未新增依赖、迁移、lockfile或扩大asset/capabilities，未生成安装包，第三步实现尚未提交。根文档修改前备份位于.codex-checkpoints/p4-4-step3-20261009/；既有一致数据库备份见第二十八节。

人工验收：观察工作台侧栏上下留白，收起/展开辅助轨以及显示全局播放胶囊后仍居中；播放器→我的歌单→本地歌单，创建/重命名/删除，右键曲库或搜索歌曲添加，刷新和重启后确认记录；导出.m3u8/.m3u后重新导入，重复项不增加、缺失文件显示失效并跳过，失败保持原歌单/原文件；播放歌单时确认其他音源队列与既有歌词/进度正常。第四步等待本步人工确认。


## P4.4 亮色主题与歌词定位回归修复（2026-10-10，待人工复验）

- 用户报告亮色Agent历史按钮白底浅字、播放器固定深蓝与本地曲库白面板割裂，以及亮暗模式当前歌词滚出视口。本轮暂停第四步视觉功能，只修复回归；修改前第三步保存检查点c6e1b76，根文档备份在.codex-checkpoints/p4-4-theme-lyrics-20261010/。
- 原因：Agent深色玻璃抽屉继承亮主题btn-soft浅底；播放器背景和歌词/按钮色为固定深色模式值，而曲库使用页面主题；歌词offsetTop属于舞台offsetParent却当成滚动容器内部坐标，普通模式行还可能Flex压缩。视频可见当前高亮离开列表；修复前真实浏览器垂直中心偏差约147px。
- Agent抽屉内历史/周报/上传/语音按钮与输入框使用深色玻璃表面的文字和悬停变量，保持原抽屉主题和功能。亮色播放器普通/全屏改白色玻璃基调，文字/歌词高亮用深蓝，搜索、队列、曲库、歌单、账号及portal音乐弹窗/右键菜单同一配色；24px面板圆角、边框和柔影保留，底部胶囊760px/999px/40px及30px高斯玻璃和50px阴影保持。全屏封面背景在亮主题降至12%透明度，避免重新变暗；暗主题曲库也融入原深色玻璃。
- 歌词改用行/容器getBoundingClientRect相对差加自身scrollTop，边界钳制，仅滚歌词容器；所有模式行flex:0 0 auto并允许长句换行。根据实际clientHeight增加上下半视口留白，使首/末句也可居中。ResizeObserver观察歌词容器和当前行，处理曲库/抽屉/工具提示/窗口尺寸及换行变化，卸载取消observer/帧/计时器；切歌清除旧手动浏览等待。保留360ms平滑过渡、用户手动滚动暂停2.5秒、间奏保持前句、点击0秒seek与reduced-motion。
- 保留原257项前端，增加普通/全屏2项真实坐标系和容器尺寸变化回归，现24文件259项全部通过；npm run build通过。既有布局观察器测试改为模拟所有observer回调，本地LRC滚动测试补真实rect/scrollHeight几何，原高度/190px滚动/唯一Audio/seek断言保持。Rust代码、数据库、IPC、队列和player.ts无行为改动；Rust134/严格Clippy/构建为第三步已通过基线，本轮无需重跑后端。
- scripts/layout-browser-smoke.mjs先复现约147px偏移，再增加普通首/中/末句、全屏长中文/连续英文、亮暗400–1920px、抽屉、实际曲库面板及Agent历史可读性验证；当前行中心误差不超过2px。带封面亮色背景和歌单portal亮暗验证通过，截图已查看。此前浏览器测试只断言歌词水平边界，没有发现垂直偏移；本轮补齐该缺口。scripts/layout-dev-smoke.mjs read增加无歌词正文的可见性/中心偏差测量。
- npm run tauri dev此前已退出且无桌面进程，本轮重启并保留当前窗口；临时CDP19227/独立profile只在进程环境。只读确认用户47首本地队列正在播放、当前高亮可见，不自动切页/切歌或修改用户数据；原生视觉/听感仍由用户验收。未打包、回归修复未提交；第三步及本轮修复待验收后再推进第四步。

人工复验：亮主题打开Agent抽屉确认历史按钮清晰；音乐播放器切换本地曲库/网易云、展开队列/歌单，检查白色玻璃与面板边界；普通/全屏分别拖动到歌曲开头、中段、末尾，确认高亮位于歌词容器中心，缩放窗口和开关抽屉后仍可见；暗主题复查，手动滚歌词2.5秒后恢复跟随。保持原播放/队列/歌词交互。


## P4.4 第四步：全屏封面氛围与唱片视觉收尾（2026-10-10，待最终人工验收）

- 用户要求亮色全屏恢复与暗模式相同的封面氛围，并明确授权完成后继续剩余任务；本轮先保存上一轮回归检查点cc00d45，再实施第四步。此前等待第四步授权的描述由本次继续指令取代；P4.4四步功能均已实施，最终原生视觉/听感仍待人工验收。
- 亮主题白色玻璃规则仅作用于普通播放器；全屏亮暗统一封面背景blur(70px)/brightness(.42)/saturate(1.3)、浅色文字和深色玻璃抽屉。此决定取代7.21中亮色全屏白底/12%封面背景；普通模式、曲库及音乐portal弹窗的白色玻璃保持。底部760px/999px胶囊、40px留边、30px玻璃和50px柔影保持。
- AlbumBackdrop使用player.coverUrl，与唱片共享实际封面来源，本地受控asset也参与氛围适配。独立Image.decode后才显示，切换身份立即移除旧背景，迟到结果忽略；无图/坏图回退深海蓝背景。CoverImage明确loading/ready/empty/error，加载期间显示蓝色呼吸渐变与提示，失败/无图显示柔和占位；尊重reduced-motion，解码和动画不等待或重载音频。
- VinylRecord增加同心沟槽、边缘高光、固定反光层与中心轴阴影，唱片/封面旋转，外侧反光和唱针保持独立。SVG唱针播放时1.1秒落针并轻微回弹、暂停时0.7秒抬针；装饰层pointer-events:none，不新增Audio/IPC/定时器。补齐普通唱片容器宽度，避免百分比固有尺寸使唱片缩小。
- 浏览器缩放补查发现旧半视口padding会撑住缩小前的高度，导致歌词视口越过舞台。改用滚动容器内::before/::after占位，保留首末句居中；极窄全屏去除600px固定最小高度。新增实际歌词视口必须位于舞台内的断言；保留rect相对坐标、ResizeObserver、360ms平滑滚动/2.5秒手动浏览及长句换行。
- 保留259/134（含221/116），新增1项背景快速替换/迟到decode/失败降级及Audio/src/seek/暂停/队列保持回归，扩展封面加载/失败断言；当前前端24文件260项、Rust134项全通过。npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过。首次沙箱校验因临时模块ENOENT/路径canonicalize及Tauri OUT_DIR缺失不能完成，使用批准的普通进程重跑通过；既有MSVC linker_messages与增量缓存hardlink复制提示如实保留，未屏蔽警告。
- scripts/layout-browser-smoke.mjs真实Edge隔离模拟IPC验证加载/失败占位、落针/抬针与reduced-motion、唱片尺寸、亮暗400–1920px封面背景、长句/歌词视口边界、抽屉/胶囊/单Audio/seek；scripts/playlists-browser-smoke.mjs亮暗歌单与portal检查通过，截图已查看。npm run tauri dev此前进程退出，本轮确认无应用/1420后重启并保留；只读曾确认用户47首本地队列正在亮色全屏播放、封面ready/唱针engaged、当前歌词可见且中心误差小于1px，随后用户收起并暂停，未自动操作用户界面或播放。
- root/仓库AGENTS、PROJECT_SUMMARY与P4_PLAN已更新，修改前文档备份在.codex-checkpoints/p4-4-step4-20261010/docs-before。临时CDP19227/独立WebView profile仅进程环境，未新增后端行为、数据库迁移、依赖、lockfile或权限。本轮改动未提交，未生成安装包；最终人工检查亮色全屏随封面变化、普通白色玻璃、切歌加载与歌词缩放、暂停/恢复唱针及歌单/M3U原生对话框。


## P4.4 亮色中性透明玻璃续修（2026-10-10，待人工验收）

- 用户要求亮色侧栏返回键无底色、全屏退出键无蓝色且更透明、右侧歌单改白色玻璃、全局胶囊和侧栏更通透。本轮前保存第四步检查点dc84804；只修改ui.css与隔离浏览器验证脚本，不改播放器/歌词/队列/导航层级/应用自定义逻辑。
- 参考https://github.com/rdev/liquid-glass-react的低雾度、边缘高光、柔影与内容保持清晰的视觉处理，用现有CSS实现；没有引入组件依赖或宣称具备其SVG折射/弹性效果。亮色双轨侧栏使用中性白色32%→14%玻璃、12px blur/140%饱和度、内侧高光和柔影，标题/图标/分类数量改深色；返回箭头默认及悬停均透明无底色、2px描边，铅笔功能和键盘焦点保留。
- 亮色全屏退出键白色约4.5%底色/8px blur与中性边框，无蓝色填充；播放队列和我的歌单在普通/全屏共用白色82%→62%玻璃、18px blur和深色文字/次级灰字。全屏歌单入口也去蓝底。亮色普通/全屏/全局播放胶囊统一3.5%白色底色、14px blur/140%饱和度及50px高斯柔影；暗模式原有深海蓝、30px播放玻璃保持，24px抽屉/999px胶囊、40px底部间距及抽屉互斥/避让保持。
- 减少透明效果时，新增侧栏/抽屉/全屏退出键使用实色并关闭模糊；只限定亮主题，未把白色覆盖到暗模式或全屏封面氛围。浏览器检查发现:is中的按钮分支提高了歌手文字选择器权重，已拆出歌手规则并核对次级对比度。
- npm test -- --maxWorkers=4保留24文件260项全部通过，最终npm run build与git diff --check通过；Rust代码没有差异，134/严格Clippy为第四步已验证基线，本轮不重复后端全量检查。scripts/layout-browser-smoke.mjs补亮色中性材质、返回键透明/悬停/折叠、全屏退出键、白色队列和低透明设置断言，亮暗400–1920px/歌词几何/抽屉避让/真实单Audio与seek全部通过；scripts/playlists-browser-smoke.mjs补全屏白色我的歌单与减少透明效果验证，亮暗CRUD/右键/M3U预览通过，截图已查看。
- npm run tauri dev已重新启动（此前无应用/1420端口），进程响应正常，保留人工验收。原生只读确认六入口顺序及空闲状态，没有自动切页/播放或改用户数据；视觉和听感最终由用户验收。临时CDP19227/独立WebView profile只在本次进程环境，未新增依赖/lockfile/迁移/权限，未打包。本轮材质续修尚未提交，修改前文档备份在.codex-checkpoints/p4-4-clear-glass-20261010/docs-before。

## P4.5 第一步：亮色玻璃材质与侧栏图标（2026-10-10，待人工验收）

- 用户明确授权先保存检查点，再实施亮色玻璃CSS变量和二/三级及自定义应用SVG图标。本步前保存检查点5dcf49b（父提交4021829），工作区根交接文档备份在.codex-checkpoints/p4-5-glass-icons-20261010/。本步不进入歌词拖动、列表封面或自定义背景。
- ui.css建立--glass-bg/blur/saturation/border/inner-highlight/shadow/text/muted/rim变量；亮色侧栏24px、普通/全屏/全局胶囊30px模糊和180%饱和度，较上一轮12/14px不降模糊质量。中性透明背景、内侧高光、多方向边缘反光和柔影分层，masked伪元素pointer-events:none，文字不经过filter。采用CSS材质，不宣称SVG/Shader真实折射；暗模式材质、导航层级、胶囊尺寸/40px间距及抽屉互斥避让保持。
- 复用icons.tsx补影视/音乐/AI等分类和11个内置应用的本地线性SVG；appIcons按内置ID及原名称/目标识别，替换条目和自定义应用使用分类回退，未知分类用apps。常用项复用应用图标并显示小星标；SVG为装饰且不抢键盘焦点，分类展开箭头仍独立。无需图标包/远端favicon，也不修改wb_apps格式和应用编辑/排序/启动逻辑。
- 真实浏览器采样隐藏文字后的合成背景，包含渐变/背景模糊/阴影/透明度，校验文字对比度>=4.5；当前场景最低侧栏6.33、普通胶囊9.16、全屏胶囊6.01、全局胶囊7.16。发现并修复亮色全屏时间半透明及减少透明效果时全局时间继承浅色的问题；低透明偏好关闭模糊/边缘反光，保留可读底色。采样验证不等于任意未来自定义背景的全像素保证，背景功能实施时需追加覆盖。
- 保留全部260/134，新增2项前端图标/自定义回退/名称及常用标记回归，现24文件262项前端、Rust134项全部通过。npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过；既有MSVC linker_messages和增量缓存hardlink复制提示仍保留。最终兼容修正后布局12项和构建通过，未修改TS target或依赖。
- layout-browser-smoke加入合成背景对比度、24/30px模糊、非交互masked边缘、分类/应用SVG及减少透明效果验证，沿用亮暗400–1920px、歌词/抽屉/单真实Audio/src/seek检查；playlists-browser-smoke亮暗歌单/右键/全屏检查通过，截图在检查点visual/并已查看。visual-contrast.mjs使用已捆绑pngjs，不新增package依赖。
- npm run tauri dev已启动并保留，进程响应正常；原生只读确认六入口和空闲状态，未自动改变用户播放/队列/界面。复用原P4.4 WebView profile，临时CDP19227仅进程环境，不写项目配置。未更改Rust/IPC/数据库/播放器所有权/权限/lockfiles，未打包，本步实现未提交；等待人工验收后再获准推进下一步。
## 三十四、P4.5 SVG 液态玻璃独立预览（2026-10-10，待人工验收）

- 用户批准首轮独立预览，检查点07a241e（父提交ac51c1a）；根文档备份在.codex-checkpoints/p4-5-svg-preview-20261010/。尚未接入正式侧栏/播放胶囊，必须等本轮人工验收后再推广；歌词拖动、列表封面、自定义背景不在本轮范围。
- LiquidGlass使用backdrop-filter:blur(3px) saturate(1) url(#实例ID)采样真实背景；按胶囊轮廓/边缘法线生成原生DPR的PNG位移图，feImage→静态feTurbulence微扰→中性值校正→三组feDisplacementMap→feColorMatrix提取RGB→feComposite加法重组。中心零位移，噪声不作用于整片背景，内容/高光层独立。逻辑distortion=3映射胶囊scale90、80px侧栏57.6；aberration=1对应通道scale差±2（最大约1px边缘色散），是本项目视觉校准，不宣称提取到Figma Canvas的内部算法。
- main.tsx用import.meta.env.DEV+lazy加载独立入口；右下角“液态玻璃预览 DEV”或?preview=liquid-glass打开。385×170/80×440两组基础模糊与液态玻璃对比，背景含网格/彩色块/文字条纹，同组同步滚动，支持自动移动、明暗背景和参数重置。减少动态效果时关闭背景动画；位移图只在尺寸/DPR变化重建，observer/帧/键盘/背景inert与焦点均清理。正式构建已确认不包含预览组件/样式/文案。
- 预览为body portal，工作台/播放器保持挂载，背景所有body portal临时inert；关闭还原原状态/焦点。未导入player或创建Audio，未修改引擎、Rust、IPC、数据库、权限、依赖或lockfiles。预览标题文字独立对比底色，不随背景折射；正式页面原24/30px材质保持。
- 保留262/134并新增6项前端回归：中心/相反边对称、圆角法线、独立关闭色差/参数边界、实例唯一ID/resize/dispose、预览关闭保持挂载/Audio/焦点/inert、背景同步/重置。前端25文件268项、Rust134项、前后端构建、严格Clippy均通过；既有MSVC linker_messages/增量缓存hardlink复制提示保留。
- 浏览器界面检查确认实际背景文字/网格沿边弯折、色差随轮廓分离、同步scrollTop、两种尺寸、侧栏按钮与完整SVG、明暗背景、移动开关和关闭恢复。tauri dev已启动并保留，Windows原生窗口可见且响应；原生视觉最终由用户验收，未自动操作用户播放/队列。无打包，本轮实现未提交。


## 三十五、P4.5 SVG 玻璃限定接入（2026-10-11，待人工视觉验收）

- 用户确认预览方案后曾要求全部按钮接入，随后明确收回为“只应用于左侧侧边栏和全局胶囊”。最终范围仅.sidebar-shell直属.island-surface、.mp-mask直属.mp-bar及.player-dock；所有按钮、对话框和抽屉保持原样。第三十四节的正式接入等待限制已被本次授权取代，其他P4.5功能不扩展。
- 实施前检查点03aa8ce；根文档及收回范围前的文件备份在.codex-checkpoints/p4-5-global-glass-20261010/。提取共享LiquidGlassFilter，复用已验收的真实背景采样、原生DPR轮廓位移/RGB三通道分离：blur(3px)、saturate(1)、distortion=3、aberration=1、#f7ffe0染色7%。原24px侧栏圆角、999px胶囊、760px全屏宽度和40px底部留边不变；文字不经过filter，减少透明和系统强制颜色仍可覆盖。
- GlobalLiquidGlass稳定挂在App旁，以共享ResizeObserver/IntersectionObserver及MutationObserver发现可见材质；同几何共享位移图，隐藏/卸载释放，尺寸/DPR变化才重建，每帧最多创建3张图，无滚动/播放进度轮询或常驻动画循环。只写容器标记/CSS变量，不插入或重排React子节点，不触碰player/唯一Audio、IPC、数据库、权限、依赖和锁文件；独立DEV对比预览保留。
- 保留268项前端测试并新增8项范围/几何共享/资源释放/低透明/StrictMode/交互与Audio不重挂载/无逐进度计算/失败回退/当前背景对比度回归，26文件276项及npm run build通过。当前对比度测试针对既有浅背景和全屏暗化封面，不代表未来任意自定义背景。Rust134项、offline/locked严格Clippy与构建在本轮先前检查通过；收回范围后后端无修改，既有MSVC linker_messages等提示保留。
- 收回范围后浏览器界面核对亮暗侧栏、普通/全屏播放胶囊使用SVG滤镜；button[data-liquid-glass]和使用SVG backdrop-filter的按钮均为0，侧栏返回键背景透明、全屏退出键保留原8px模糊。布局脚本仅更新获准材质断言并通过语法检查，未声称本轮完整脚本或400–1920px全矩阵重新运行。减少透明的双向行为由单元测试覆盖；浏览器无Tauri IPC，业务操作不作为原生验证。
- 开发进程退出后确认无应用/1420监听，最终用隐藏后台启动器执行npm run tauri dev并确认应用响应和1420监听，日志保存在上述检查点tauri-dev.stdout.log/tauri-dev.stderr.log。曾只读确认原生全屏播放胶囊与原按钮显示正常、用户音乐正在播放；最终重启后主界面可见，随后窗口最小化，未自动恢复窗口或改变播放/队列。完整侧栏界面复核截图在上述检查点visual/scoped-glass-sidebar-browser.png（隔离浏览器）；原生截图在visual/scoped-glass-native.png。临时CDP19227和沿用WebView profile仅进程环境，未写项目配置。本轮改动未提交、未打包；最终材质观感由用户人工验收。


## 三十六、P4.5 歌词拖动、列表封面与个性化背景（2026-10-11，待人工验收）

- 用户要求继续未完成任务，批准续接P4.5任务3–5。修改前保存检查点42dd333（包含上一轮限定范围的SVG玻璃成果）；根文档备份、测试输出、开发日志和原生截图在.codex-checkpoints/p4-5-remaining-20261011/。液态玻璃仍仅用于左侧双轨侧栏、全局及播放器底部胶囊，所有按钮保持原样。
- MusicLyrics增加Pointer Events拖动（兼容鼠标/触摸/触笔）：超过5px才捕获指针，手动滚动时暂停自动跟随，按歌词视口中心最近句显示时间，松开/取消/失焦立即恢复跟随；拖动不自动seek，普通点击及0秒歌词跳转保持。切歌、歌词替换、卸载清理捕获/监听/动画；滚轮/键盘浏览原2.5秒暂停保持。未改player.ts或Audio所有权。
- TrackArtwork为搜索、三源队列、曲库、歌单歌曲与歌单摘要提供统一缩略图及无图/损坏占位。可视区域才解析本地library_resolve_cover，独立RequestScope过滤迟到结果并取消，封面不阻塞播放。在线歌单保留coverImgUrl；本地歌单摘要使用首曲，快照仅允许既有音乐图片服务公开封面URL（统一HTTPS、拒绝凭证/端口/其他主机），继续禁止音频直链/本地asset路径落盘。旧空封面快照使用占位，无数据库迁移。
- backgrounds.rs提供read/pick/commit/reset/discard五个窄IPC，原生Rust选择器是新增路径唯一入口；窗口/目标绑定15分钟选择token，最多16个待提交，预览/正式背景分别授权单文件，替换/恢复撤销本槽位，不影响音乐/封面授权。配置存app_config_dir/backgrounds.json，记录规范路径、类型、尺寸和文件指纹，不保存asset URL；复用atomic_write，损坏配置/失败写入保留旧文件，两个目标独立更新，重启重新校验授权；失联/改变显示错误并回退默认。capabilities、CSP:null、asset scope=[]和锁文件均保持。
- 支持JPG/JPEG/PNG（≤25MiB、≤1600万像素、单边≤8192），GIF（≤16MiB）及MP4（≤256MiB）；动态背景≤2073600像素、单边≤1920，支持竖屏。Rust检查扩展名/文件头/体积、图片尺寸；WebView在12秒预算内解码尺寸后才提交token（MP4不自写复杂容器解析器），不能解码/超限不提交。原始文件改动需重新选择；不转码、不承诺特定帧率或所有机器零卡顿，实际MP4编码支持和持续CPU/GPU表现需人工验收。
- BackgroundProvider稳定包裹App；主界面/播放器背景独立，静态图片cover适配，MP4 muted/loop/metadata且不创建Audio。页面隐藏、窗口失焦、播放器关闭/打开遮蔽主界面以及prefers-reduced-motion时暂停视频；GIF移除动画src改用一次canvas静态帧。视频卸载释放src/load、StrictMode重放恢复src，异步probe卸载中止并丢弃token。亮暗蒙层及全屏深色蒙层对最黑/最白背景的指定文字色计算对比度≥4.5；这不是任意图片每个控件像素的原生合成保证。
- 保留原276/134及原断言，新增14项前端和6项Rust回归，当前28文件290项前端、Rust140项通过。全量前端用npm test -- --maxWorkers=4（与Rust编译同时运行的默认高并发曾出现3项5秒超时，未放宽断言/超时）；npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过。局部最终视频生命周期修正后重跑背景/歌词19项与构建，再跑全量290项通过；既有MSVC linker_messages提示保留。
- npm run tauri dev已隐藏后台启动并保留，应用响应正常，原生设置页两套选择入口可用，实际原生选择器打开及取消后默认路径/按钮恢复已观察。截图native-background-settings.png、日志tauri-dev.stdout.log/tauri-dev.stderr.log位于检查点目录。沿用原WebView profile，无新增CDP参数，不操作播放/队列/曲库/账号；实际图片/GIF/MP4显示、重启恢复、歌词拖动听感和封面观感由用户在当前窗口人工验收。本轮无安装包，功能改动未提交。

- 原生开发日志00:51:26出现一次ResizeObserver未投递通知提示；后续日志未重复，应用仍响应，来源尚未定位，不作为零控制台错误或完整原生视觉通过的证据。若验收可稳定复现，再据具体操作定位，未全局屏蔽error。


## P4.5 背景遮挡/播放器占位与品牌图标修复（2026-10-11，待人工验收）

- 用户明确授权立即修复。先保存完整工作区补丁、未跟踪文件和根文档，备份在 `.codex-checkpoints/p4-5-background-brand-fix-20261011/`，HEAD 仍为42dd333；没有提交或覆盖上一轮成果。上一轮7.27/第三十六节的全局蒙层方案已被本轮要求取代。
- 根因：BackgroundSurface渲染86%亮暗全屏scrim；App.css两处 `.mp-mask > *:not(.mp-bg)` 将背景覆盖为relative并参与flex布局。移除scrim DOM/CSS，两处旧规则排除custom-background；app背景fixed/inset0/z-1，player背景absolute/inset0/z-1，宿主isolation:isolate保证负层仍可见。图片/视频保持opacity1、无filter/backdrop-filter、object-fit:cover，无全局染色或模糊。只对顶部标题、歌词/歌曲信息提供局部对比底色；默认背景和既有限定范围玻璃不变。
- AppBrandIcon使用本地11品牌映射：爱奇艺/优酷/腾讯视频/QQ音乐/酷狗为官网彩色favicon；哔哩哔哩/网易云为Simple Icons SVG，DeepSeek/ChatGPT/Kimi/豆包为Lobe Icons SVG。来源、固定提交和许可在public/brands/README.md；不增加包依赖或运行时网络。Kimi白色标记配黑底、ChatGPT黑色标记配白底，原18/19px尺寸保持。新建同名常用应用也识别品牌；被替换的内置项仍走分类回退，损坏图片回退分类图标。
- 管理应用的添加/编辑均可上传PNG/JPG/WebP（最多2MiB、4096单边），解码后居中缩至96×96 PNG（最多100000字符）保存为可选iconData；上传优先、可恢复默认，未知自定义应用保留分类图标。异步解码支持取消/超时/卸载清理，保存等待处理完成；wb_apps旧结构兼容，加载拒绝远端/主动SVG图标值。saveApps失败不提交React状态，表单保留并提示，防止图片触发存储配额后假成功。
- 最终前端29文件296项（保留290项基线，更新与当前要求冲突的蒙层/线性图标断言并新增6项），npm run build通过；Rust140项、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过，既有MSVC linker_messages保留。本轮不改Rust/IPC/权限/数据库迁移/音乐引擎/锁文件。
- scripts/background-brand-browser-smoke.mjs在隔离Edge/模拟IPC验证11个本地图标均解码成功，实际上传/保存/重载/恢复；亮暗主题、640/1280/1920宽度的普通/全屏，添加背景前后stage/record/lyric/bar几何完全一致，背景覆盖整个视口且无滤镜/透明度/额外子蒙层，Audio对象/src/12秒seek/暂停和队列不变。另以临时真实WebM验证同一video元素层级/静音循环/减少动态效果暂停；不等于后端MP4编码接受或真实用户文件验收。截图在备份visual/并已查看；原layout脚本仅同步品牌选择器，本轮不声称全量旧脚本重跑。
- 复用正在运行的npm run tauri dev，Vite热更新展示当前修改；保留用户窗口/播放/曲库/账号，不自动操作原生界面。最终照片/GIF/MP4原图色彩、原生背景持久化与交互观感由用户验收。本轮未生成安装包。


## P4.5 歌单/队列抽屉定位严重回归修复（2026-10-11，待人工验收）

- 用户报告歌单与队列不论背景均落到左下，要求暂停其他任务优先修复；本轮只处理抽屉回归与相关验证。修改前完整补丁/未跟踪文件/根交接文档备份在 `.codex-checkpoints/p4-5-drawer-regression-20261011/`，HEAD仍42dd333，未提交现有工作。
- 已确认是上一轮主代理CSS修改引发：App.css两处通用子项选择器新增:not(.custom-background)后，优先级从0,2,0变为0,3,0，超过ui.css的.mp-mask>.music-drawer，覆盖position:absolute/z-index:9为relative/1。修复前隔离Edge实测无背景640px普通模式抽屉top708.94、bottom900（视口840），正文流占位且右距40，断言明确失败；不是猜测，之前背景矩阵漏掉抽屉呼出。
- 两处规则改为仅选普通流内容的.mp-mask > :where(.mp-top,.music-stage,.mp-bar,.mp-library,.mp-error,.mp-lyric-hint)，优先级0,1,0；不再对所有直属子项设置定位与层级，抽屉/背景/搜索结果各自拥有定位。保留原抽屉absolute/right16/top88/bottom按胶囊高度避让/z9，窄屏right10/top70。播放器原已createPortal到body，抽屉是覆盖全屏fixed/inset0/z300的.mp-mask直属子项，确认没有挂在App侧栏/正文，无需再次Portal丢失主题和高度变量。背景仍无全局蒙层；不改业务或Audio引擎。
- 更新已有背景CSS防线与队列/歌单Portal挂载断言，前端29文件296项、npm run build、git diff --check通过。扩展background-brand-browser-smoke：48组（队列/歌单×有无背景×亮暗×普通全屏×640/1280/1920）逐次真实呼出，验证计算样式absolute/z>=9、父容器fixed且直接挂body、右距/顶部/底部/可点击命中/动画、单抽屉/关闭与Audio/src/seek/暂停/队列保持。16张1280px抽屉截图在visual/，已查看有无背景代表图；before/保留修复前错误截图。
- scripts/playlists-browser-smoke.mjs重跑通过：亮暗歌单详情/右键菜单Portal/从详情新建/添加歌曲/M3U预览与确认/全屏/减少透明效果，使用隔离内存IPC且不触碰个人数据。Rust未修改，本轮未重跑140项/Clippy；最新后端验证仍为7.28结果，未宣称本轮新完成。
- 本轮起始已无Tauri进程和1420监听，重新以隐藏后台启动器执行npm run tauri dev，沿用p4-4-step1的WebView profile且未新增CDP参数。确认原生窗口标题个人工作台、Responding=true、Vite1420与当前App.css热更新；开发日志/启动器位于备份目录。保留窗口供用户人工验收，不自动操作原生播放/队列/曲库/账号，未打包。


## 三十九、P4.5 歌词通透、亮色侧栏/胶囊对比度与DEV入口清理（2026-10-11，待人工验收）

- 用户要求移除普通/全屏歌词矩形遮罩、增强亮色侧栏对比度、删除液态玻璃DEV按钮，并追加亮色全局胶囊对比度。修改前补丁/未跟踪文件/根交接文档备份在.codex-checkpoints/p4-5-immersive-contrast-cleanup-20261011/，HEAD仍42dd333；保留既有背景、品牌及抽屉修复，不提交或打包。
- 原因是personalization.css在自定义背景下给普通歌词与全屏mp-full-copy添加了深/浅底色；已删除这两条底色规则。mp-lyric-panel/mp-full-copy/mp-lyric统一transparent，无边框/投影/背景模糊。自定义背景下歌词使用浅色、当前句暖色及局部text-shadow；亮色默认背景原深色歌词仅在无自定义背景时应用，避免旧高优先级规则将文字染暗。不改容器尺寸、歌词mask渐隐/滚动spacer、Pointer拖动/点击seek/自动跟随逻辑，不新增全局遮罩。
- 亮色两轨侧栏、普通/全屏播放器胶囊、收起播放器后的全局player-dock使用82%中性浅色局部填充及不透明深色文字/图标；次要文字加深，进度/音量轨道与滑块增强分离。保留3px blur/saturation1/SVG折射、RGB分离、边缘高光及原布局；暗色玻璃参数不改，减少透明效果时仍使用实底。全屏亮色胶囊也统一深色控件，避免浅底配白字。
- main.tsx移除DEV懒加载与挂载；删除LiquidGlassPreview.tsx和liquid-glass-preview.css，清理globalGlass的lg-preview实验页专属排除。保留生产GlobalLiquidGlass/通用LiquidGlass及显式data-liquid-glass-off语义。过时预览交互测试替换为通用玻璃blur与Canvas失败降级测试；原几何/生命周期/播放/歌词回归保留，光学测试补黑白背景及选中填充对比度。
- 前端29文件296项与npm run build通过。background-brand-browser-smoke完成48组队列/歌单×有无背景×亮暗×普通全屏×640/1280/1920右侧定位、遮挡/关闭/动画矩阵，增加歌词各层计算样式透明与实际文字色、无DEV按钮/旧preview=liquid-glass参数不启用调试页、亮色纯白/纯黑/彩色花纹背景合成像素对比度；包含可见工作台辅助轨与全局胶囊，最低5.13:1，普通/全屏播放器胶囊最低7.85:1（采样检查，不宣称任意用户壁纸全像素保证）。保留图标上传/动态背景及同Audio/src/12秒seek/暂停/队列检查。
- layout-browser-smoke全量复验通过：400–1920px普通/全屏、长中英文歌词换行与当前句居中、封面异步/唱针、同Audio播放暂停与关闭重开、抽屉避让、亮暗及减少透明/动态效果。代表截图在visual/与layout/且已查看，包含亮色歌词/花纹侧栏与胶囊/暗色全屏。未修改Rust，本轮不重复Rust140/Clippy，最新后端结果见7.28。
- 本轮开始无workbench-tauri进程或1420监听，使用备份目录start-tauri.ps1隐藏启动npm run tauri dev，沿用p4-4-step1 WebView profile，无新增CDP参数。原生个人工作台窗口Responding=true，Vite1420及CSS热更新正常；保留窗口供用户验收。测试使用隔离Edge与模拟IPC，不操作原生播放/队列/背景/曲库/账号；真实图片/GIF/MP4、原生手感和观感待人工验收，既有MSVC linker_messages提示保留。


## 四十、P4.5 恢复通透玻璃、仅增强前景与歌曲信息显示（2026-10-11，待人工验收）

- 用户纠正上一轮82%浅色填充使液态玻璃变为实底，明确只允许调整文字，并说明歌曲信息是原有内容消失而非要求重新设计位置。本轮备份在.codex-checkpoints/p4-5-glass-foreground-repair-20261011/；此前7.30的82%填充方案已撤回，历史采样数字不代表当前透明材质结果。
- global-liquid-glass.css恢复原材质：亮色侧栏/普通播放器胶囊/全局dock为7%浅黄叠加10%白色，亮色全屏沿用原18%深色玻璃；保留3px blur、saturation1、SVG折射/RGB分离、边框高光及投影。ui.css恢复胶囊8%浅色fallback，撤销侧栏82%变量覆盖和上一轮轨道/滑块改色。暗色材质保持。
- 亮色仅更改前景：文字/图标用不透明浅色字、深色text-shadow与0.3px字边，SVG图标只在自身加drop-shadow；不在整岛上施加前景filter、不加全局遮罩。Chromium按钮默认不继承text-shadow，已在这些表面的按钮显式继承；暖色播放按钮维持深色图标且无字边。减少透明效果仍为原有实底偏好，并修复全屏实底时间文字继承白色的问题。
- 歌曲信息没有新增或移动DOM；普通模式仍在唱片下方，全屏仍在歌词上方。用户截图中的普通模式歌名/作者节点可见，未复现数据丢失；检查发现自定义背景下普通作者仍被旧亮色选择器染暗，已用限定父级的更明确选择器修复，歌名/作者统一浅色+文字阴影，并取消旧背景标签。两模式原有信息加flex-shrink:0防止挤压折叠，不修改歌曲状态、播放或歌词交互。曾临时尝试普通模式新增歌词上方包装，但按用户纠正完全撤回，PlayerParts最终布局与修改前一致，不以此冒充恢复。
- 保留296项并新增歌曲信息普通/全屏切换回归，前端29文件297项、npm run build通过。光学回归断言材质alpha确切为.18/.1，文字边缘对比度独立计算；不再用白色实底保证任意壁纸平面文字4.5对比度。visual-contrast增加前景字边/阴影/图标核对，减少透明效果仍实际采样背景并保持4.5门禁。
- background-brand-browser-smoke在白/黑/彩色花纹背景确认原玻璃alpha与SVG，前景阴影/字边及图标可用；歌曲信息非空、有可见尺寸/视口位置、全屏位于歌词上方、自定义背景实际文字色正确。48组有无背景×亮暗×普通全屏×队列/歌单×640/1280/1920矩阵及图标/图片视频/同Audio/src/seek/暂停/队列检查保持。layout-browser-smoke全量复验通过400–1920、歌词居中/长句、封面/唱针、关闭重开、抽屉避让、主题及减少透明/动态。代表截图已查看，visual/与layout/位于备份目录；不能声称用户实际消失场景已原生复现。
- 复用正在运行的npm run tauri dev，通过Vite更新；未操作原生播放/队列/背景/曲库/账号，保留供用户复验原有歌曲信息和玻璃观感。Rust无修改，本轮不重跑Rust140/Clippy，无新安装包。


## 动态照片、独立声音和自动图标后续增强（2026-10-11）

- 用户补充实际不动的是JPG动态照片，并要求可独立关闭背景声音而保持画面运动；本轮同时接续新增应用自动识别官方图标。检查点为b0708ba，根文档和工作区补丁在`.codex-checkpoints/motion-photo-icons-sound-20261011/`。此前P4.5已完成/已验收结论保持，本轮是用户授权的后续增强，尚待本轮原生人工验收。
- 直接原因是背景按扩展名将动态照片作为普通JPG。新增motion_photo.rs解析JPEG APP1/XMP的MotionPhoto目录或旧MicroVideo偏移，校验内嵌MP4范围/ftyp/tkhd尺寸，提取到应用缓存并以原受控单文件asset/Range播放。保留原JPG及配置路径，不上传/转码/改写原文件；旧静态JPG配置若文件未变，读取时自动识别返回动态资源。缓存只清理本模块生成且不被任何背景授权持有的MP4，清理错误保留低噪声诊断，不把已保存设置误报失败。
- 主界面与播放器各有“背景声音”开关，默认关闭，使用wb_background_sound_v1独立保存。声音切换仅改video.muted，不重设src/seek、不pause/load，不影响现有音乐Audio/队列/进度。若浏览器拒绝有声自动播放，回退静音继续画面并提示。隐藏/失焦/减少动态偏好仍暂停动态背景；此处是声音与动画解耦，不撤销用户的减少动态偏好。原背景不占位/无全局遮罩/歌词透明/玻璃材质保持。
- 新增application_icon IPC：网址只请求目标origin的首页、官网声明的icon/apple-touch-icon和favicon回退；HTML5 tokenizer支持非XML HTML/实体/base并忽略script伪标签，不发送启动网址查询参数、账号或cookie。逐跳校验公网HTTP(S)/DNS并固定解析结果，单响应2MiB、整体6秒、最多4任务；PNG/JPEG/WebP/ICO统一解码为96×96 PNG。EXE/本地LNK经Windows Shell提取图标，初始化/释放COM与GDI句柄，不启动程序，不根据任意名称搜索猜品牌。
- AppIconPicker按目标500ms去抖获取，上传优先；自动图标与目标绑定，旧请求/卸载结果忽略。autoIconData/autoIconTarget随wb_apps保存，离线继续使用缓存，获取失败回退原品牌/分类并允许上传。添加/编辑等待当前图标处理完成，保存失败仍保留表单。应用管理弹窗改body Portal，修复有全局播放胶囊时“添加应用”按钮被遮挡的真实浏览器回归。
- 不增加SQL迁移或放宽asset scope/CSP；npm lockfile保留，Cargo lockfile保留并记录新增直接引用的已有XML/HTML/base64依赖和图标WebP解码依赖。HEVC是否可播放仍依赖系统解码能力；本机已安装HEVC扩展，实测用户原图内嵌1280×720、3.908667秒、6712106字节HEVC视频可解码、画面像素变化。
- 自动验证：前端30文件302项，Rust145项常规回归通过；另两个明确忽略于常规离线门禁的专项已手动运行：用户原始动态照片解析通过，Python官网真实图标获取通过。百度官网首次现场请求未获取到图标，不宣称所有网站保证成功；按原回退路径处理。background-brand-browser-smoke保持48组亮暗/宽度/普通全屏/抽屉矩阵，新增真实照片画面变化、开声再静音后同video/src且loadstart=0、音乐Audio/12秒seek保持，以及自动图标添加/保存/重载。代表截图已查看。npm run build、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked全部通过；MSVC既有linker_messages保留。layout-browser-smoke全量400–1920px、亮暗/玻璃/歌词/封面/抽屉/同Audio检查通过。
- npm run tauri dev已隐藏启动辅助进程并保留可见原生窗口（Responding=true），复用p4-4-step1的WebView profile。临时CDP19227仅绑定127.0.0.1/本次环境，不写项目配置。原生只读调用确认主界面与播放器的已有JPG配置均返回video/motion_photo且授权成功；独立静音视频探针验证真实WebView2播放原图HEVC，0.86秒48帧，并保持音乐Audio/src/queue/暂停状态。真实application_icon IPC从Python官网取图并解码96×96成功。未自动切页/切歌/改队列/选背景/改账号或偏好；原生开关手感与实际听感由用户验收。隔离Vite1421测试服务已结束，1420开发窗口保留。
- 本轮未生成新安装包，7.32的34.27MiB正式安装包仍对应旧验收版本。真实原生听感、选择器体验与新功能最终人工验收由用户完成。

## WorkBuddy图标与添加窗口回归修复（2026-10-11）

- 官网SVG图标转换为受限96×96 PNG；EXE优先直接提取内嵌资源，修复原Shell句柄绘制失败，并兼容带引号路径。自动识别失败可原目标重试；管理窗口只通过“完成”关闭，移出/外侧点击/拖选释放保留输入。
- 保留动态照片、独立背景声音、玻璃材质、单Audio和受控asset等约定。检查点`.codex-checkpoints/workbuddy-icons-dialog-20261011/`；前端304/Rust147、严格Clippy与构建通过，WorkBuddy网站和EXE真实专项通过，浏览器48组矩阵与原生真实IPC解码核验通过。开发窗口已保留供人工复验；未生成新安装包，详细交接见PROJECT_SUMMARY.md7.34和AGENTS.md第四十三节。
