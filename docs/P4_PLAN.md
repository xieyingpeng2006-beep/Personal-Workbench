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
