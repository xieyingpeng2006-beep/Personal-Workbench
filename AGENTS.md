# AGENTS.md

> **播放岛布局与 Work 工作区（2026-11-12）**。除 Agent 主页面外，播放岛悬浮于页面，页尾预留滚动空间。24h 的页面标题、日期控制及全天行固定在顶部，时间轴滚动经过播放岛，日/周共用日期操作。Work 输入框右侧可管理工作区，归档和删除撤销访问，恢复后重新授权。原生端按所选目录的权限模式处理读取和新建成果。详见 docs/AGENT_SESSIONS_WORKSPACES.md。

> **用量中心、播放岛与 Max 节点（2026-11-12）**。所有 AI 凭据（含 ElevenLabs）集中在用量中心。用量中心使用整页滚动，播放岛悬浮，页尾内容可以滚到岛上方；本地账本直接读预载 SQLite，支持手动刷新与失败重试。设置「个性化」可通过确认气泡保留或隐藏播放岛，Agent 主页面始终隐藏，播放状态不受影响。播放键与胶囊统一材质，ChatGPT Max 静态节点与其他档一致。详见 docs/USAGE_CENTER.md。

> **助手设置与会话读取（2026-11-10）**。前端数据库模块热更新后直接复用 Tauri 预载的 SQLite 连接池，助手配置与会话读写无需等待新的前端连接。临时 SQLite 和隔离浏览器已验证模块重载后的读取。详见 docs/AGENT_PICKER_CLEANUP.md。

> **模型供应商与桌宠动画（2026-11-10）**。模型选择器和凭据页统一供应商全名，下拉与搜索框对齐。模型列表打开时浮宠暂避，关闭后原位显示。欢迎区与浮宠保留上一段已解码画面直至新动作首帧就绪，失败时回到待机动画。542 项前端测试、构建及亮暗双尺寸浏览器回归通过，加载失败由浏览器模拟。详见 docs/AGENT_PET_MODULE.md。

> **第三方模型管理与官方名称（2026-11-10）**。自定义模型表单展开后显示「收起」，重新展开保留草稿。第三方凭据页支持测试未保存或已保存的配置，并与 Chat / Work 共用可编辑的模型目录。模型选择和用量页统一显示服务商目录名称，历史筛选与导出沿用原始 ID。540 前端、298 Rust（7 忽略）、严格 Clippy、构建及亮暗四尺寸浏览器回归通过，原生开发版已启动。连接测试使用合成响应。详见 docs/USAGE_CENTER.md。

> **用量账本与第三方 API（2026-11-10）**。修正 CLI 复制按钮贴合，原生账本读取独立于前端业务初始化。Chat / Work 增加 OpenAI 兼容第三方接入和本地 Token 筛选。百炼支持沿用原密钥更改地域，账单按阿里云 AccessKey、资源包单位和到期时间展示。537 前端、298 Rust（7 忽略）、严格 Clippy、构建及亮暗四尺寸浏览器回归通过，原生已核对现有账本、复制按钮与北京地域。真实第三方调用和百炼账单待联调。详见 docs/USAGE_CENTER.md。

> **用量明细与顶栏时间（2026-11-10）**。本地用量展示最近 6 条调用，完整记录在应用内窗口按当前筛选每页读取 25 条。用量中心五个子页统一对齐与边距，宽屏充分利用内容区。App 顶栏内置时钟，按设备本地时间逐秒更新，窄窗优先保留标题与时间。537 项前端测试与构建通过，隔离浏览器检查覆盖亮暗主题与多尺寸、明细分页和时钟对齐。隔离原生 WebView2 已核对五页布局、亮暗色明细、筛选分页、关闭后位置恢复和时钟走秒。详见 docs/USAGE_CENTER.md。

> **用量中心改进（2026-11-10）**。设置移除重复统计，凭据入口直达用量中心。五个子页共用固定页签和稳定的内部滚动区，切筛选时保留上一份报表。Codex 与 Grok 可检测本机 CLI、打开登录终端和读取额度。订阅、额外 Credits 与按量 API 分开。月度窗口按当前账户实际返回情况显示，进度按已用比例从零增长，70% 和 90% 分别进入黄、红状态。GLM 普通与 Coding Plan 密钥各自支持中国和国际。537 前端、296 Rust（7 忽略）、严格 Clippy、前端与原生开发构建通过。亮暗三尺寸共 48 张浏览器截图验证，覆盖用量条变色和月度窗口按来源显示。实际账号和原生 WebView2 人工验收尚未执行。详见 docs/USAGE_CENTER.md。

> **用量中心（2026-11-09）**：主侧栏在 Agent 与设置之间新增独立入口，复用图标中心、按钮尺寸和选中态。读取现有 Token 账本，支持日期/服务商/模型筛选、每日图、明细分页和 CSV 汇总。参考 AIQuotaCenter 接入六个来源的余额和额度、历史、阈值提醒、可选后台监测。复用 Chat / Work 加密凭据，GLM Coding Plan 和阿里云 AccessKey 独立存放。536 前端、294 Rust（7 忽略）、严格 Clippy、前端与原生开发构建、亮暗三尺寸 42 张隔离截图通过。真实服务商账号、原生 WebView2 人工与安装包未验收。详见 docs/USAGE_CENTER.md。

> **桌宠菜单退出/下拉可读性（2026-11-03）：欢迎页与浮宠共用菜单支持外部点击/Escape关闭，菜单内部操作与一次点击切页保持；鼠标不再留下整块蓝框，键盘焦点保留。助手设置三处下拉选项显式适配亮色白底深字/暗色深蓝底浅字及原生color-scheme。536前端与构建、28张亮暗双尺寸展开选项/交互截图通过；未做原生WebView2人工/付费API/安装包验收。详见 docs/AGENT_PET_MODULE.md 最新修正。**

> **全局模型搜索/桌宠模组/同步方案（2026-11-03）：模型搜索覆盖所有服务商已有目录和自定义模型；助手设置新增整套桌宠常驻形象/动作/触发/菜单操作，欢迎页与浮宠共用本机素材，关闭按钮44px/图标22px居中。low点亮统一蓝色流光与细星短尾，保留逐档速度和Max同色炫光。535前端、最终30项与构建、188张亮暗双尺寸有效截图、360帧定位检查通过；无原生完整/真实付费API/安装包验收。日历与微信/支付宝/主要银行同步为方案交付，尚未连接来源，详见 docs/AGENT_PET_MODULE.md、docs/AGENT_POWER_MOTION.md、docs/DATA_SYNC_DESIGN.md。**

> **桌宠首帧与思考动效（2026-11-03）：默认定位/切页/缩放取消位移过渡，手动位置跨切页保留、重启初始化；点亮low/high/Max提高到1.8/2.4/3.2倍，Max常态1.4倍并小幅增强同色炫光，点亮前后配色一致。529前端与构建、439帧定位和172张亮暗截图通过；单次动效采样无新增布局计算。仅前端，无原生完整动态视觉/付费API/安装包验收。详见 docs/AGENT_POWER_MOTION.md 与 docs/APP_HEADER_ADAPTATION.md。**

> **播放器全屏跳屏修正（2026-11-03）：取消前端解除/恢复最大化的中间窗口，改为一次原生全屏切换；项目内固定Tao 0.37.1，仅修正Windows全屏客户区不应使用任务栏工作区的条件，普通最大化避让任务栏不变。529前端/249 Rust、严格Clippy、前端与原生开发构建、40张隔离截图通过。原生复测被物理Escape中止，本轮无跳屏/黑带视觉验收待完成。详见 docs/PLAYER_FULLSCREEN_TRANSITION.md，覆盖上一条全屏实现。**

> **顶栏/播放器全屏/桌宠（2026-11-02）：突出标题并压缩日期、固定快捷待办与Agent入口，背景下复用液态玻璃；待办弹窗居中与亮白/暗蓝适配。音乐全部界面隐藏系统三键；修复无边框最大化进入全屏的任务栏高度黑带，进入前解除最大化、退出恢复，原生2560×1440全屏及Escape/关闭恢复已验证。鲸鱼娘默认右侧中部，手动位置跨切页保留、重启初始化、取消随机位移。完整527前端/最终28相关测试、249 Rust、严格检查/构建及116张亮暗隔离截图通过；无安装包/多显示器/真实播放验收。详见 docs/APP_HEADER_ADAPTATION.md。**

> **Agent 配色与窗口工作区（2026-11-02）：无low能力型号仅显示“默认”；主窗口无边框最大化并保留任务栏，提供窗口控制与顶边拖动。鲸鱼娘设置稳定居中、固定外框/内部滚动及切页过渡；Chat/Work/抽屉/设置亮色白底、暗色鲸鱼娘深蓝，Agent输入区不再撑出整页滚动。517前端、前端与原生构建、亮暗双尺寸200张隔离截图通过；原生白底与无标题栏已观察，窗口/任务栏完整人工验收未做。详见 docs/AGENT_SURFACES_WINDOW.md。**

> **Chat/Work 助手与预览（2026-11-02）：Chat 主入口恢复 API 模型选择，默认明确 low（未核实能力的旧/自定义型号如实回退）；每轮提供详细模型身份供助手回答，不在思考页加信息区。鲸鱼娘支持名字/本地形象/默认要求和 SQLite 记忆管理；960px 阅读列、回复与产物自动跟随/上翻暂停、右侧产物预览及窄窗覆盖已完成。514前端、构建、亮暗双尺寸148+36张隔离截图通过；未做真实付费 API/原生人工/安装包验收。详见 docs/AGENT_PERSONALIZATION_PREVIEW.md。**

> **Max 保色与15粒子加速（2026-11-01）：Max 点亮前后滑轨/星点配色保持一致；low/high/Max 点亮后15个粒子、熄灭恢复10个，原节点和时间轴保留。low/high提至1.4倍、Max提至2.2倍，实际思考参数不变。498前端、最终相关12项、构建及亮暗双尺寸148张页面+8张动效截图通过，单次15粒子采样无新增布局计算。详见 docs/AGENT_POWER_MOTION.md 最新约定。**

> **闪电泛白修正（2026-11-01）：移除轨道白色渐变叠层，降低近白光晕并提高蓝/紫色饱和度，收窄滑块辉光；10个运动粒子、速度、思考参数和后台暂停保持。498前端、构建及亮暗双尺寸148张页面+8张动效截图通过。详见 docs/AGENT_POWER_MOTION.md 最新修正。**

> **闪电点亮增亮与流畅度（2026-11-01）：low 天蓝/冰青、high 宝石蓝/冰蓝、Max 明紫/玫紫高光，完整保留10个运动粒子及原方向/周期/实际参数。限定绘制范围，页面不可见时暂停并连续恢复。498前端、构建及148张页面+8张动效亮暗双尺寸截图通过；单次隔离采样无新增布局计算，不宣称普遍FPS提升。原生浮层已观察，详见 docs/AGENT_POWER_MOTION.md。**

> **多服务商 API 与自动模型更新（2026-11-01）：新增 Kimi / GLM / 千问并统一 DeepSeek 模型卡片、思考滑轨和动效；官方目录自动同步、同系列新版替换旧内置型号，自定义其他/旧型号独立保留。新增密钥 DPAPI 加密、地域路由与请求隔离。498 前端/249 Rust（7忽略）、严格检查/构建及148张亮暗双尺寸隔离截图通过；原生开发版启动已观察，无真实付费推理/安装包验收。详见 docs/AGENT_PROVIDERS.md。**

> **Work 通用文件与音频（2026-11-01）：保留任意格式原文件及真实产物字节，新增中文 PDF、ODF/ZIP、代码与二进制输出；ElevenLabs 歌曲生成/转录、TXT/SRT/LRC 与本地 WAV 转换已接入。单文件32 MiB、文件库1 GiB，未知格式不宣称已解析。490前端/243 Rust（7忽略）、严格检查/构建及96张亮暗双尺寸隔离截图通过；中文PDF渲染已核对，无真实付费音频/安装包验收。详见 docs/AGENT_WORK_FILES.md。**

> **闪电点亮态分档配色（2026-10-29）：low 动态采用浅蓝/天蓝，high 动态采用明亮宝石蓝，流光、星尘、短尾和闪电光晕分别适配；Max 保留紫色。静态配色、左向动效、速度及实际推理参数保持。480前端回归、构建及亮暗双尺寸88张隔离截图通过；无付费推理/安装包验收。详见 docs/AGENT_POWER_MOTION.md 最新修正。**

> **low/high 闪电动效（2026-10-29）：low、high 可手动点亮闪电显示 Max 同款左向流光与星尘，保持实际思考强度、滑块位置和保存参数；熄灭恢复静态。Max 闪电连续1.8倍加速保留，切档/换模型清除闪电。480前端回归、构建、亮暗双尺寸88张隔离截图通过；无付费推理/安装包验收。详见 docs/AGENT_POWER_MOTION.md 最新行为。**

> **Agent 动效参考细化（2026-10-29）：high 改明亮宝石蓝并增加切档色彩过渡；Max 改柔和蓝紫流光与细小星尘，按用户纠正统一向左流动、短尾朝右，保留闪电连续 1.8 倍加速与实际 Max 参数。478 前端回归、构建、亮暗双尺寸80张页面和8张连续动效截图通过；原生帧率/付费推理/安装包未验收。详见 docs/AGENT_POWER_MOTION.md 当前实现。**

> **Agent 配色与流星动效（2026-10-29）：high 改深海蓝，Max 六条流星向右运动，手动闪电以 1.8 倍速连续加速。减少粒子与背景尺寸并使用 transform，保留减少动态效果和实际 Max 参数。478 前端回归、构建及亮暗双尺寸80张隔离截图通过；原生帧率/付费推理/安装包未验收。详见 docs/AGENT_POWER_MOTION.md。**

> **Agent 启动等待修复（2026-10-29）：原生启动复现抽屉早于 SQLite 读取会话，现主页面/抽屉等待初始化完成自动加载，真实读取失败仍保留提示与重试。478 前端回归、构建及含慢启动场景的亮暗双尺寸76张隔离截图通过；原生重载已观察，真实工作区授权/付费推理/安装包未验收。详见 docs/AGENT_PICKER_CLEANUP.md 续接章节。**

> **Chat / Work 会话与选择器精简（2026-10-28）：纯空会话不自动存历史，重复新建复用并保留草稿/附件；所有模型自动同步官方目录与名称，移除手动刷新及冗余说明。模型/工作区浮层紧凑对齐，工作区路径去重且已连接当前项不重复保存，保留重启授权。476 前端回归、构建、亮暗双尺寸76张隔离截图通过，原生抽屉模型浮层已观察；无付费推理/安装包验收。详见 docs/AGENT_PICKER_CLEANUP.md。**

> **闪电手动点亮修正（2026-10-28）：四档为默认（实际 low）、low、high、Max；只有已提交 Max 后才可手动点亮闪电，亮灭都保持实际 Max，不再跟随最高档自动发亮。离开 Max 或换模型会熄灭；默认位置独立记忆，旧关闭档映射到默认 low。469 前端回归、构建及亮暗双尺寸76张隔离截图通过；无付费 API/安装包验收。详见 docs/AGENT_SESSIONS_WORKSPACES.md 手动闪电修正。**

> **会话管理 / 工作区 / Max（2026-10-28）：Chat/Work 历史改为搜索与时间分组列表，支持重命名、置顶、复制文本、多选与事务删除；旧自动保存不能恢复已删除记录。工作区支持最近目录、搜索、切换和断开；四档滑轨去掉鼠标外框，闪电切换真实 Max 并恢复先前档位。467 前端回归、最终相关24项与构建、亮暗双尺寸68张截图通过；无付费 API 或安装包验收。详见 docs/AGENT_SESSIONS_WORKSPACES.md。**

> **Chat / Work 视觉与动效（2026-10-28）：按 Codex 参考图统一紧凑顶栏、860px 阅读列及一体化输入区；模型/思考浮层支持真实档位滑轨、跟手拖动/松手提交、键盘/重置、最高档流光星尘及减少动画。周报/用量/操作记录收进会话工具，修正抽屉对比度和小窗口欢迎裁切。459 前端回归、构建及亮暗双尺寸 44 张截图通过，原生主页面/抽屉已观察；仅前端，无付费 API/安装包验收。详见 docs/AGENT_LAYOUT.md。**

> **双 Chat 通道（2026-10-28）：主页面与抽屉可切换官网版 / 自定义 API 版，分别记忆选择；官网登录配置保留，API 提供本地聊天、附件、助手工具和上下文指标。切换保护正在执行的请求并保留面板内草稿/附件/所选会话；未配 Key 不静默执行本地规则。458 前端回归及构建、亮暗双尺寸检查通过；仅前端改动。Work 仍走 API，本次不扩充其执行引擎。详见 docs/AGENT_CHAT_WORK.md 顶部新增章节。**

> **Chat / Work（2026-10-27）：Chat 改为 DeepSeek 官方内嵌网页并保留独立登录环境，抽屉仅 Chat；本地规则助手零 API，Work 延用 API，加入工作区、任务步骤及真实 PPTX/DOCX/XLSX 等文件。附件分类/正文提取、V19 会话保存与上下文估算已完成。455 前端/240 Rust（7 忽略）、严格 Clippy/构建及亮暗双尺寸回归通过；原生官网可打开，用户确认登录。网页不提供精确 Token，不保证永久登录；本轮无付费 API/安装包验收。详见 docs/AGENT_CHAT_WORK.md，覆盖此前 Chat 使用 API 的描述。**

> **Agent 模型与用量（2026-10-27）：默认 Flash 随官方稳定别名自动升级，现为 Flash-1017；新增模型及关闭/低/高/最高思考选择，7天/30天/累计 Token 与矩形柱状图。Rust 统一记账、工具思考上下文续传、窄抽屉输入区优化；438前端/236 Rust（7忽略）、严格Clippy/构建通过，真实 Flash low 两次工具往返708 Token与账本一致。详见 docs/AGENT_MODELS_USAGE.md。**

> **审计修复（2026-10-26）：A01–A12、R1–R5 已修复，六类维护债务已处理；430 前端/232 Rust（7 忽略）、严格 Clippy 和构建通过，npm audit 为 0。业务备份恢复/旧数据修复预览、任务文件并发、父子任务与 Agent 原子审计、播放器恢复、导入时区、启动器和资源读取上限已验证。隔离原生大文件播放/自然续播/快捷方式参数通过；详见 docs/PROJECT_AUDIT_FIXES_20261026.md。**

> **应用拖动排序（2026-10-25）：应用分类内与常用应用支持独立拖动，默认中文拼音/英文A–Z，标题圆箭头恢复默认。跟手/让位/归位/自动滚动/防误启动，386前端与构建及亮暗双尺寸浏览器检查通过。详见docs/APP_SORTING.md及最新章节。**

> **全项目流畅度优化（2026-10-25）：372前端测试/构建及亮暗布局回归通过；用户已批准仅动态背景简化RGB色散，保留功能、布局和按钮动效。动态背景隔离对照慢帧约42–55ms→18ms，开发版1420已打开。详见docs/PERFORMANCE_OPTIMIZATION.md及最新章节。**

> **三平台会话维护（2026-10-25）：酷狗AutoLogin与QQ微信登录新凭证已实测原子写回；网易云保留CSRF及官方新凭证。正常6小时检查/临时失败30分钟退避，明确失效提示已实现。真实2/8/2歌单可读，363前端/228 Rust、严格Clippy/构建及亮暗检查通过。QQ号码登录和网易云未实测成功续期，不保证固定天数。详见第七十八节、7.69及docs/MUSIC_SESSION_MAINTENANCE.md。**

> **歌单左侧抽屉/曲库居中（2026-10-24）：普通与全屏的“我的歌单”改左侧，播放队列保留右侧；舞台按方向避让。本地唱片与歌词最大960px居中并保留间距；酷狗顶部“搜歌单”移除。358前端/构建、54张隔离与12张真实亮暗截图检查通过，同Audio/媒体地址/暂停状态/队列保持。见第七十七节、7.68、docs/MUSIC_DRAWER_LAYOUT.md。**

> **本地歌单详情（2026-10-24）：按网易云歌单布局改为主区域详情；封面/名称/六列表格，添加歌曲在播放全部右侧等高对齐，右上角“本地歌单 - 自建名称”。原管理功能收进更多操作，在线页面不改。358前端/构建、20张亮暗双尺寸检查及真实窗口4首/封面/添加取消/单Audio保持通过，详见第七十六节、7.67、docs/LOCAL_PLAYLIST_PAGE.md。**

> **歌曲目录修复（2026-10-23）：酷狗个人歌单/完整分页/官方简介、两平台邓紫棋歌手匹配、QQ登录搜索及个人封面已修复。真实酷狗8歌单含378/378首、QQ三组搜索各30首及两张封面加载通过；356前端/220 Rust、严格Clippy/构建及28张视觉检查通过。最新见第七十五节、7.66、docs/MUSIC_CATALOG_FIXES.md；此前顶部胶囊/酷狗VIP成果见第七十四节。**

> **品牌胶囊/账号会员（2026-10-23）：按标注增加网易云红、酷狗蓝、QQ绿胶囊；账号卡片固定图标/平台名/登录状态/会员四列，最右显示普通/VIP/SVIP或待确认。会员读取独立于登录，绑定revision且有界缓存；酷狗缺可靠等级保持待确认。前端355项覆盖、Rust215项、严格Clippy/构建及36张亮暗双尺寸检查通过。见第七十三节、7.64、docs/MUSIC_MEMBERSHIP_VISUAL.md。**

> **QQ官方接入与右侧歌单（2026-10-23）：用户已授权 QQ，实施前提交 `0688eb2`。右侧歌单固定本地/网易云/酷狗/QQ 四页签，搜索品牌胶囊与账号共享视觉已完成。QQ个人歌单、106首完整分页、50首歌手作品、歌词、CDN206及单Audio暂停/seek实测通过；账号验证兼容当前无uin的官方会话响应。354前端/213 Rust、严格Clippy和构建通过。详见第七十二节、7.63、docs/QQMUSIC_ONLINE.md。本条覆盖历史禁止QQ描述；不恢复LX，酷狗个人歌单/完整大歌单仍有既有缺项。**

> **酷狗官方在线接入（2026-10-21）：用户已确认新增官方酷狗通道。歌曲/同名歌手/匹配作品/公开歌单搜索、独立账号窗口及共享视觉已接入；真实IPC 50首/100首匹配作品通过。登录后已补齐官方会话验证，原生状态verified；原歌曲正式URL/歌词及CDN206通过。大歌单官网仅返回部分，个人歌单同步未实现，不能宣称全闭环完成。详见第六十九节、PROJECT_SUMMARY.md7.60、docs/KUGOU_ONLINE.md。本条覆盖P5禁止新增酷狗的历史范围，不恢复QQ/LX。**



> **网易云搜索与歌手主页（2026-10-20）：完整在线歌曲列表、同名歌手卡片/热门曲预取、独立歌手主页及返回已实现；复用现有Cookie/取消/单Audio。真实IPC“曾沛慈”10763返回50首。337前端/173 Rust、严格Clippy及构建通过，亮暗双尺寸页面验证；详见第六十六节、PROJECT_SUMMARY.md7.57与docs/NETEASE_ARTISTS.md。**

> **网易云CDN 403客户端标识修复（2026-10-19）：对照本机Mineradio及同账号原歌曲ID实测，官方播放请求补`os=pc`可将第1/5首新地址403转为206；只规范化请求，不改SQLite账号、不换歌曲/音源。333前端/171 Rust、严格Clippy及构建通过；最终原生联调见第六十五节和docs/NETEASE_CDN_CLIENT_CONTEXT.md。**

> **网易云断流恢复（2026-10-19）：error/stalled/waiting限次重取官方地址、metadata后保留seek/暂停、代理显式UA/Referer及安全原因诊断已实现。333前端/170 Rust、严格Clippy与构建通过；真实Edge合成HTTP断流/停滞续播通过。最新第六十四节、PROJECT_SUMMARY.md7.55、docs/NETEASE_PLAYBACK_RECOVERY.md。**

> **网易云官方网页登录（2026-10-19）：节点式双栏毛玻璃账号面板、亮暗主题、可关闭连线、扫码等待/绿色保存状态及手动Cookie兜底已实现。独立800×600隐私WebView，工作线程读取HttpOnly MUSIC_U，SQLite成功后自动关闭并通知主窗口，保留独立验证与单例Audio。324前端/167 Rust、严格Clippy和构建通过；隔离原生窗口/合成Cookie保存关闭测试通过，开发版已启动，真实扫码待用户验收。最新第六十三节、PROJECT_SUMMARY.md7.54、docs/NETEASE_LOGIN.md。**

> **本地曲库布局/全局视觉对齐（2026-10-18）：本地歌名/歌手移到右侧歌词上方，唱片按实际舞台高度避让；目录默认折叠为数量，歌曲区占剩余空间并独立滚动。全局文字位置/字号/颜色/对比度、卡片间距及玻璃重复计算优化已实施。319前端/163 Rust、严格Clippy及构建通过；原生布局/Audio状态保持验证通过，开发版供人工验收。最新第六十二节、PROJECT_SUMMARY.md 7.53、docs/VISUAL_ALIGNMENT.md。**

> **本地歌词/封面修复（2026-10-17）：播放及重载实时读取同级LRC，支持清理标点、歌手标题互换、重复标题和UTF-8/GBK；无外挂时读FLAC/Ogg歌词及MP3 USLT。缺失封面播放时补提取为500px JPEG，唱片放大25%。315前端/163 Rust、构建与严格Clippy通过，真实新目录三首歌歌词/封面读取通过。最新第六十一节及PROJECT_SUMMARY.md 7.52；旧目录条目仍保留，人工验收使用新目录曲目。**

> **P5.0（2026-10-17）：用户已授权完成全部四项任务；当前仅本地曲库与网易云官方通道。酷狗/QQ音乐/LX解析及JS引擎依赖已删除，V17删除插件注册表并过滤旧来源；多文件/原生拖拽导入、500px JPEG封面、歌单批量添加和无直链温和提示已实现。最终验证及限制见第六十节、docs/P5_LOCAL.md；本条覆盖历史音源能力及阶段等待描述。**


> **LX删除音源（2026-10-16）：新增确认删除、lx_remove_source、安全停用/Worker回收/媒体撤销、V15全版本事务删除及共享哈希文件清理。文件占用明确提示并保留可恢复清单。364前端/257 Rust用例、严格Clippy及构建通过；真实dev删除联调通过，现有用户音源不自动删除。最新第五十九节/7.50。**

> **官方测试输入修复（2026-10-16）：完整Cookie提取唯一MUSIC_U、丢弃其它字段；脚本兼容对象/JSON字符串的songmid，确切1430287528用例通过。仓库凭证占位恢复为空，个人配置保留在本机私人副本。355前端/252 Rust、严格Clippy及构建通过；最新第五十八节/7.49。**

> **网易云官方测试音源（2026-10-16）：按用户要求停止第三方3.js适配；新增netease-official-test.js及测试说明，只用官方ids/br表单接口，无需新增加密垫片。手填MUSIC_U仅允许精确官方播放POST接口，任何重定向剥离，CDN不带Cookie。351前端/251 Rust、严格Clippy及构建通过，真实账号/出声待复测。最新第五十七节/7.48。**

> **3.js 域名与日志（2026-10-15）：本次resolve实际为script_error/Error domain_forbidden，源请求88.lxmusic.xn--fiqs8s而已保存授权仅music.163.com。新增有界脱敏console、拒绝域名和媒体状态日志；LX网易云CDN补固定Referer。348前端/249 Rust、严格Clippy及构建通过。最新第五十六节/7.47。**

> **LX请求头策略/V14测试修复（2026-10-15）：已允许User-Agent与X-Request-Key，继续禁止Cookie/Authorization/Host；跨源移除Key，拒绝日志脱敏且不阻断其它请求。V14清理修复，346前端/247 Rust通过。最新第五十五节/7.46。**

> **3.js resolve定位与基础Polyfill（2026-10-14）：console.group缺失已修复；当前明确阻塞为User-Agent/X-Request-Key请求头未支持。346前端/34项LX集成、严格Clippy及构建通过；Rust全量仍有1项既有V14临时DB清理失败。见第五十四节/7.45。**

> **LX播放修复（2026-10-14）：空的已保存白名单导致resolve后拒绝，现支持显式编辑保存；真实原生代理206、Audio进度和seek通过。343前端/239 Rust、Clippy及构建通过；最新第五十三节/7.44。**

> **LX JS错误诊断与极简MP3音源（2026-10-14）：最新范围见第五十二节、PROJECT_SUMMARY.md7.43、examples/lx/README.md。开发版提供有限长且脱敏的异常name/message/stack；业务IPC仍只返回固定码。**

> **LX 初始化超时修复（2026-10-14）：Probe 15秒、分阶段安全日志、普通JS严格模式兼容，336前端/235 Rust及严格Clippy/构建通过。最新续接见第五十一节和PROJECT_SUMMARY.md7.42。**

> **LX 兼容层与 IPC（2026-10-13）已实现，最新335前端/232 Rust，严格Clippy及构建通过，tauri dev供验收。最新范围以第五十节、PROJECT_SUMMARY.md7.41与docs/LX_COMPAT.md为准，历史阶段等待不覆盖本轮授权。**


> 本文件是给 AI 编码代理（Codex、Claude Code 等）在本仓库协作时的操作指南。
> 项目：**个人工作台**（`workbench-tauri`）—— Tauri v2 + React 19 + TypeScript + Rust 桌面应用。

> **2026-10-11 最新交接：P4.5 已完成，用户已确认全部验收通过；npm run release 已成功生成34.27 MiB的Windows x64 NSIS安装包。整个项目已完成功能见下方第零节及 PROJECT_SUMMARY.md 1.1；最终约定/产物SHA-256见第四十一节与7.32。前端297/Rust140、严格Clippy及构建通过。历史待验收/暂停及已撤回方案不能覆盖最新状态。**

> **后续增强（2026-10-11）：动态照片JPG播放、独立背景声音开关与新增应用自动图标已实现；本轮验证/限制见第四十二节及PROJECT_SUMMARY.md7.33。P4.5原正式发布仍见第四十一节。**

> **LX第二阶段续接（2026-10-13）：用户已明确授权继续Supervisor/Windows Job Object、V15和HTTP Broker；三部分已实现，325前端/220 Rust、构建和严格Clippy通过。最新范围见第四十九节、PROJECT_SUMMARY.md7.40和docs/LX_PHASE2.md；历史引擎准入暂停已被本次授权覆盖。**

> **QQ音乐第二阶段（2026-10-11）：用户已明确授权并完成V13、MusicService/播放器四源接入、QQ标签与官方侧栏图标验证。最新源码312前端/175 Rust常规回归、严格Clippy及构建通过，tauri dev已保留，待本阶段人工验收。搜索上游限制及后续边界见第四十五节、PROJECT_SUMMARY.md7.36和docs/QQMUSIC_PHASE2.md；不得将历史第一阶段暂停记录当成当前状态。**

## 零、当前全部已完成功能与阶段状态

> **账号保存新契约（2026-10-12）：用户明确要求非空Cookie先写SQLite/V14为unverified，独立后台验证不得阻止保存。四状态标记、温和失败Toast、酷狗最后有效重复字段、music_account_status及重验IPC已实现。325前端/194 Rust、构建/严格Clippy通过，tauri dev保留待人工验收。以第四十七节和PROJECT_SUMMARY.md7.38为准，覆盖所有历史“验证成功才允许保存”描述。**

> **官方通道/媒体会话第一阶段（2026-10-12）已实现并待人工验收：QQ官方候选搜索、酷狗歌词/搜索超时修复、三源严格账号输入与分类、Rust loopback流代理。319前端/188 Rust常规测试、前后端构建、严格Clippy及真实Edge代理播放/seek通过。最新续接见第四十六节、PROJECT_SUMMARY.md7.37、docs/OFFICIAL_MEDIA_PHASE1.md。三平台真实VIP/匿名免费直链未验收，不进入LX阶段。**

P0/P1 一致性与生命周期、P2 模块拆分及发布门禁已完成；P3 适配层/曲库已完成并验收；P4.1–P4.4 系统/音乐/布局成果已纳入当前版本；**P4.5 已完成、全部人工验收通过**。本表覆盖整个项目，历史章节记录各阶段当时状态，不是新的实施授权或待办清单。

| 模块 | 已完成能力 |
| --- | --- |
| 工作台业务 | 今日聚焦/逾期/待办/日程；月周日程/农历/纪念日提醒；待办看板拖动及优先级/截止日期；账户/快速记账/流水/收支分类/月度预算；Markdown任务计划分组/进度/断点续做/写回；周月复盘报告存储。 |
| AI与桌宠 | DeepSeek流式聊天、Key/连接/余额/用量、附件、业务工具查询和写入确认、操作记录/撤销及记忆；请求停止/代际隔离；透明鲸鱼娘动作/拖拽/点击回应/菜单/台词。在线与语音能力依赖账号、网络及WebView支持。 |
| 应用与偏好 | 内置/自定义应用、分类导航、收藏/排序/编辑/启动、业务全局搜索/快捷记账/快捷键帮助、提醒/Toast、亮暗及减少透明/动态偏好、本地启动口令（非数据加密）。 |
| 数据基础 | SQLite业务持久化、保存后提交UI、真实事务/失败保留、JSON备份恢复、CSV/ICS/JSON-LD导入、CSV/iCal/Markdown/JSON-LD导出、7份日期快照、确认清空；原子文件、SSE解码、请求取消、模块化hooks与IPC。 |
| 音乐播放 | 本地曲库与网易云/酷狗/QQ 官方通道，分源队列、搜索/歌手/歌单/歌词和账号会话维护；无可用直链温和提示。保持全局唯一 Audio、HMR owner、取消与播放意图；LX 不恢复。 |
| 曲库与元数据 | 目录及多文件导入、窗口拖拽、MP3/FLAC/OGG原样播放、加密文件识别跳过、标签/同名LRC、去重及受控asset；新封面最大500px JPEG。手动元数据及旧PNG封面兼容。 |
| 歌词 | LRC及后加发现/重扫原位刷新、严格在线匹配、V12持久缓存/手动绑定、搜索预览/导入/恢复自动/重新加载、高亮/渐隐/换行/跟随、点击seek含0秒、Pointer拖动浏览/时间预览与松开恢复。 |
| 歌单与M3U | V12本地歌单CRUD/去重添加/移除、右键新建并添加、即时刷新/失效快照/按源播放、网易云歌单独立页签、M3U/M3U8编码/路径预览确认导入及原子顺序导出。库外文件不自动导入，在线导出为稳定页面链接。 |
| Windows系统 | 托盘显示/隐藏/退出/播放控制、全局媒体键、普通键盘焦点规则、SMTC歌曲/封面/控制桥接和降级；保持前端播放器为唯一播放权威。 |
| 全局UI | 六入口/双轨悬浮岛/三级应用/折叠与居中响应式、全局及播放器胶囊、普通/全屏黑胶/唱针/封面骨架、舞台测量避让、顶层 Portal 左侧歌单/右侧队列抽屉。 |
| P4.5视觉 | 限侧栏/胶囊的SVG折射/RGB液态玻璃、原通透染色/高光/阴影、文字图标对比度；主界面/播放器独立JPG/PNG/GIF/MP4背景、路径配置/选择token/受控授权/暂停清理；透明歌词；11品牌图标/分类回退/上传恢复；移除DEV入口与最终文字细节修复。 |
| 工程与发布 | V18追加迁移、两个lockfiles、前端/Rust回归、严格Clippy及构建；P5源码与原P4.5安装包分开，最终结果见第六十节。 |

详细功能/限制在 PROJECT_SUMMARY.md 1.1–1.2，最终发布状态在 7.32。PROJECT_SUMMARY.md 与本文件的父目录副本和仓库副本须同步；仓库副本纳入 Git，避免只修改仓库外文档而未保存交接成果。

## 一、常用命令

以下命令从 `WORKBENCH_ROOT\workbench-tauri` 执行（工作区根目录没有 package.json）；Cargo 命令从 src-tauri 执行。

```bash
# 前端热更新开发（仅 Vite，无桌面窗口）
npm run dev

# 桌面应用开发（窗口 + 后端热编译）
npm run tauri dev

# 前端构建（tsc 类型检查 + vite 打包 → dist/）
npm run build

# 正式发布入口（前端构建门禁 + Windows NSIS）
npm run release

# 直接打包也经过相同前端门禁
npm run tauri build

# 前端回归测试
npm test

# 单独编译 Rust（快速验证后端改动，不打包）
cd src-tauri && cargo build
```

> **发布门禁已建立**：`beforeBuildCommand` 为 `npm run build`，构建失败必须停止。release 与直接 tauri build 均由 hook 构建一次前端，禁止清空 hook 或用旧 dist 兜底。

## 二、架构速览

```
src/（React 前端）
├── App.tsx          # 根布局与业务状态组合、视图分派、主题/锁屏/任务计划
├── App.css          # 全部样式（单文件，较大）
├── hooks/useAppState.ts   # 全局状态 + SQLite 读写统一封装
├── components/views/      # 8 个视图（今日/日程/待办/资金/任务计划/复盘/Agent/设置）
├── components/            # Modal / PetOverlay(桌宠) / MusicPlayer / LockScreen / SearchPalette
└── lib/                   # types / constants / db(SQLite) / tools(Agent工具) / lunar / player(音乐) / apps ...

src-tauri/（Rust 后端）
├── src/lib.rs       # 应用组合、插件/状态与 IPC 注册
├── src/deepseek.rs  # DeepSeek AI（流式对话/余额/密钥存储）
├── src/music.rs     # 网易云官方聚合（共享HTTP与媒体会话）
├── src/persistence.rs # 复用 SQL 插件连接池的真实事务 execute_transaction
├── src/requests.rs  # 按窗口 + 请求 ID 取消网络任务
├── src/sse.rs       # 字节级 SSE 解码与流式 completion 累积
├── src/files.rs     # 文件 IPC、默认任务路径、原子写入/可选读取
├── src/snapshot.rs # 快照命令、有效日期、保留 7 份轮换
├── src/launcher.rs # 应用启动和开始菜单快捷方式
├── src/migrations.rs # V1–V15及V17–V18 SQL与迁移列表（仅追加）
├── src/library/     # 本地曲库、标签/封面/歌词/受控 asset
├── src/lyrics.rs    # SQLite 歌词缓存与手动绑定
├── src/playlists.rs # 本地歌单事务、M3U/M3U8
├── src/backgrounds.rs # 独立背景选择/配置/授权
├── src/system_integration.rs / system_media.rs # 托盘/媒体键/SMTC桥接
└── tauri.conf.json / capabilities/default.json / Cargo.toml
```

**数据流**：前端 `useAppState` → `invoke()` IPC → Rust 命令 → SQLite / DeepSeek / 音乐源 HTTP。

**前端异步基础**：`lib/requests.ts` 负责请求代际和 IPC 取消，`lib/agentStream.ts` 负责 Agent 事件隔离/监听生命周期，`lib/dataActions.ts` 保证清空完成后刷新；测试位于 `tests/`，配置为 `vitest.config.ts`。

**音乐引擎**：`lib/player.ts` 是全局单例（HTMLAudio 常驻，切页/关面板不断播），UI 通过订阅刷新。

## 三、关键约定

1. **数据持久化**：业务数据走 SQLite（表结构在 `migrations.rs` 的 `MIGRATION` SQL）；轻量偏好走 `localStorage`（`wb_*` 前缀）。
2. **密钥/账号**：DeepSeek Key 存 `{app_config_dir}/deepseek.key`；音乐凭证与验证状态存SQLite的music_accounts（V14），旧music.cookie仅兼容导入，保留原文件。非空先保存为unverified，独立验证不得阻断落盘，详见第四十七节。**不要硬编码或记录凭证**。
3. **新增 Agent 工具**：在 `lib/tools.ts` 定义 + `AgentView.tsx` 接入；后端逻辑在 `deepseek.rs`。
4. **新增音乐源**：在 `music.rs` 加 `xxx_search/play/lyric` 并注册命令，前端 `MusicPlayer.tsx` 加 tab 和 `Song.source` 分支。
5. **IPC 命令注册**：Rust 端 `#[tauri::command]` 函数需在 `lib.rs` 的 `invoke_handler` 里显式列出。
6. **金融配色**：遵循中国习惯——**涨红跌绿**（`FinanceView` 相关样式）。
7. **前端 TS 严格模式**：未使用变量/类型会报错（`noUnusedLocals`），改完记得 `npm run build` 跑类型检查。

## 四、踩坑记录（务必注意）

- **`contain: paint` 会破坏 `position:fixed`**：曾导致桌宠浮层完全不可见。`.card` 上不要加 `contain:paint`；浮宠用 `createPortal(document.body)` 挂载规避。
- **`scrollIntoView` 会连带滚动整页**：容器内定位当前项请用 `container.scrollTop = el.offsetTop - N`，别用 `scrollIntoView({block})`。
- **CSS 层叠顺序**：2026-10-26 已移除经解析确认等价的整段重复块；后续音乐/响应式专用样式仍有叠加覆盖，改动时检查最终生效规则。
- **`lnk` crate API**：`ShellLink::open(path, lnk::encoding::WINDOWS_1252)` 是**两个参数**；取目标用 `link.link_target()`（没有 `local_base_path()`/`arguments()` 方法）。
- **`reqwest` `.form()`**：元组必须全 `String`（`("br", "320000".to_string())`），不能混 `&str`。
- **`app.path()`**：需要 `use tauri::Manager;` 才能调用。
- **音乐直链**：当前使用网易云/酷狗/QQ官方通道，缺失直链返回audio_url_present=false；不得恢复第三方音源或跨源解析回退。

## 五、WebView2 相关

- 透明 WebM（VP9 + AlphaMode）素材在 `public/whale/anim/`（61 个文件，约 29MB，是打包体积主因）。
- 音乐内嵌 iframe 需要 `csp: null`（当前已配置，勿收紧，否则网易云外链/音频会挂）。
- 本地音频当前走 V9 曲库索引和受控 asset 协议，详见第十六节；旧会话 Blob adapter 只作兼容，不作为持久化导入。

## 六、完成改动的检查清单

1. `npm run build` 通过（含 TS 类型检查）。
2. 若改后端：`cd src-tauri && cargo build` 通过。
3. 交付安装包使用 `npm run release`，hook 强制前端构建成功再打包。
4. 涉及界面布局时，检查亮/暗主题都正常（`.cal-day.sel`、`.mp-*` 等大量用 `var(--accent)` 主题变量）。


## 七、P0/P1 后必须保持的契约

1. **保存成功的含义**：useAppState 的业务变更返回 Promise；调用方必须 await。SQLite 成功后才提交 React 状态/缓存、提示成功、关闭 Modal 或清空输入。数据库未就绪不得静默成功；串行队列和 stateRef 防止连续操作丢失。
2. **真实事务**：批量覆盖、追加导入、设置和清空使用 db.ts 收集参数化语句，再调用 persistence.rs 的 execute_transaction。它复用 `sqlite:workbench.db` 的 DbInstances pool，全部 SQL 在一个 transaction 连接执行。独立插件 execute 的 BEGIN/COMMIT 不能保证同连接，禁止替换成此做法。
3. **失败导入保留原数据**：先纯解析/收集，后一次提交；失败不提交 UI 或缓存，不显示导入成功。Settings 导入/清空 busy guard 必须保留。
4. **清空后刷新**：await clearData 成功后才 reload；失败不刷新。清空过程中/刷新前阻止写入，保留 initialized/meta/设置，避免空库被当新用户播种；预算 0 是有效值。
5. **请求 ID 与取消**：网络操作用 RequestScope；每个逻辑任务及其 IPC 子请求独立 ID。后端 `(window label, requestId)` 隔离；chat_stream 要求 ID，所有 Agent delta/done/error 都携带 requestId。取消先失效前端代际，再发后端 cancel_request。
6. **Agent 生命周期**：监听器注册完才能启动流；每个面板独立 controller。停止/卸载清理监听及未完成工具上下文，防止迟到事件、重复 done/error、迟到 IPC 拒绝污染新请求；工具 await 前后检查当前任务。取消不会回滚已经提交或进行中的业务写入。
7. **播放器单例**：只使用 player.ts 导出的全局 player。切歌取消旧 URL/回退/歌词，每次 await 后过滤过期结果；晚到的 play 错误也要按播放尝试过滤。MusicPlayer 搜索/歌单请求独立取消；关闭面板只清理 UI 请求，当前音乐继续播放。
8. **SSE 解码**：先缓冲字节形成完整 UTF-8 行/事件，支持 CRLF、多行 data 和尾段；禁止逐 chunk lossy 解码。无效 JSON/服务错误/非法工具片段及未见 [DONE] 的提前 EOF 必须失败。
9. **文件操作**：仅 NotFound 可视为未配置；目录/权限/读取/JSON 解析错误传播。写入通过 files.rs 同目录临时文件原子替换，失败保留旧文件并清理临时文件。损坏 cookie 不能当空配置覆盖；读改写保持 Mutex。app_config_dir 出错不得回退 cwd。
10. **快照**：有效真实日期 YYYY-MM-DD；只轮换符合命名的普通快照文件，保留最近 7 份；遍历/删除错误可见。任意路径 read_file/write_file 与 Windows 启动器的权限边界仍未重新设计，不能宣称已经加固。

## 八、验证基线与工具注意事项

- P0 最终前端 25 / Rust 2 项；P1 扩展后前端 **35 项（7 文件）**、Rust **10 项**均通过；npm run build、cargo build、严格 Clippy 已通过。详细覆盖见 PROJECT_SUMMARY.md。
- 修改相关代码后运行 `npm test`、`npm run build`；后端依次运行 `cargo test --offline --locked`、`cargo clippy --offline --locked --all-targets -- -D warnings`、`cargo build --offline --locked`。offline 需缓存依赖，缺失时说明并恢复依赖；保留两个 lockfiles。
- Cargo 检查顺序执行，避免并发争用构建锁。MSVC 的 linker_messages 可能输出“正在创建库 …dll.lib 和对象 …dll.exp”；严格 Clippy 已通过，不要以全局屏蔽警告代替修复，也不要宣称构建完全无 warning。
- 前端测试模拟 IPC/Audio/DOM，Rust 有真实内存 SQLite/本地文件测试；尚无真实账号网络端到端验证。迁移前安装包不是 P0/P1 发布包，后续交付必须重新构建。
- npm 曾遇 ECONNRESET，重试恢复；不要为此随意改依赖或删除锁文件。中文脚本显式 UTF-8；Python 不在 PATH，可用 Codex bundled Python（具体路径见 PROJECT_SUMMARY.md）。
- 子 Agent 审计结果由主模型结合调用方核验，不将猜测当缺陷。不得发送密钥、cookie、.env、个人数据库或备份给外部模型。

## 九、P2 实施后的模块与验证约定

- P2 已获用户确认并实施，具体交接见 PROJECT_SUMMARY.md 第 5 节；不再重复请求该方案的实施确认。
- 后端 snapshot/launcher/migrations/files 按职责拆分。lib.rs 保留组合与全部 IPC 注册，迁移版本/描述/SQL/顺序及 IPC 名称保持原样。
- 前端 useNavigation、useApps、useReminders、useAppDialogs 管理各自职责；Sidebar、AppsManagerDialog、AppDialogs 负责呈现。应用列表只由一份 useApps 管理；弹窗保存继续 await。
- MusicPlayer 位于 App 稳定根层，禁止按 view 加 key 重挂载或创建第二个 PlayerEngine。切页/关面板保留当前音频及位置。
- 提醒卸载清理 interval，权限 await 后检查当前 effect 是否仍有效；快捷键监听清理且使用最新导航回调。
- 新增 12 项前端回归，当前前端 11 文件/47 项、Rust 10 项；旧 35/10 基线全部保留。发布失败验证调用真实 npm/Tauri CLI，在隔离临时目录模拟前端失败与旧 dist。
- 统一入口 `npm run release` → tauri build → beforeBuildCommand 的 npm run build；无需再在 release 前重复构建。直接 tauri build 同样经过门禁，前端失败禁止继续打包。
- 本轮未生成新安装包，未做真实账号端到端或原生 WebView2 人工视觉验收；DOM 测试覆盖亮/暗主题切换和播放器稳定性。交付实际安装包需另行执行发布入口并验证产物。


## 十、播放器网络与渲染优化约定

- music.rs 复用 OnceLock 内的 Client；禁止每个接口重新 build 客户端。酷狗单接口 2 秒、总网络解析 5 秒（包含 JSON body），超时丢弃 Future，保留跨源回退。
- player.ts 同曲正在加载时复用同一 Promise；已加载同曲不重设 src/位置。重播/单曲循环需走明确 restart 路径。
- 直链内存缓存 TTL 60 秒、上限 64，播放失败/媒体错误失效；cookie 保存成功后必须 invalidateUrls（在组件 mounted 检查之前），避免卸载后保存成功却仍保留旧账号缓存。失败保存不清空当前有效缓存。
- toggle 暂停恢复不进行直链/歌词网络请求，缓存过期不影响现有缓冲恢复；保留取消及过期结果过滤。
- usePlayerValue 使用基础值/稳定引用 selector；禁止返回每次新建的对象给 useSyncExternalStore。Progress/Lyrics/Queue/Controls 各自订阅，避免 timeupdate 重绘整个 MusicPlayer。
- 删除非当前队列项不得重启音频；队列变更通过引擎操作并通知订阅。
- 当前前端 61 项（保留原 47 项），Rust 13 项（保留原 10 项）。总预算与 DOM Profiler 验证不等于真实网络出声时延；安装包仍需 npm run release 重新生成。

## 十一、P3 设计状态（2026-10-07）

- 用户决定暂停酷狗 VIP/高级 API 逆向；保持友好失败提示、预算与网易云回退，旧签名处 TODO 不表示已支持高级 API。
- P3 方案见 docs/P3_PLAN.md，用户已批准；阶段一适配层/兼容层已实施，必须等待用户人工验收确认才进入阶段二 V9、原子曲库导入与受控 asset 协议，阶段三同样须上一阶段确认。
- 拟统一 TrackRef / Track / PlaybackResource 与音乐源能力接口；player 保留唯一 Audio，曲库只持久化路径/元数据，不持久化 Blob 或签名 URL。
- 2026-10-07 重新验证 npm test（61）、npm run build、cargo test（13）、严格 Clippy 与 cargo build 均通过；MSVC 链接器提示仍存在。
- 阶段一新增 lib/music 适配层及后端 music/{http,account,netease,kugou}；music.rs 保留 IPC 兼容包装。直链缓存只在 MusicService，PlayerEngine 只合并整个媒体启动任务，不创建新 Audio；显示歌曲可使用 displaySong，队列身份仍用 song。
- 阶段一当前前端 72 项/13 文件、Rust 13 项全通过，前后端构建与严格 Clippy 通过。npm run tauri dev 已启动正常，窗口供用户人工验收。V9、asset 权限和持久化 UI 尚未实施；本地仍为会话 Blob。

## 十二、播放器生命周期修复（已获用户真实环境验收确认）

- 阶段一修复前检查点 `0c00889`，修复提交 `9e91ff2`；用户已确认真实环境验收通过并批准恢复阶段一。阶段二/三仍须逐阶段人工确认后开始。
- playerOwner 的全局 Symbol 所有权与 HMR dispose 必须保留；新的引擎创建前销毁旧 owner，迟到旧销毁不能删除新 owner。普通面板关闭/切页不得 dispose。
- 切歌使媒体代际失效、解绑事件、pause、移除 src、load 释放资源，再绑定当前歌曲身份/代际/src；销毁还要取消请求、账号订阅和 UI 订阅。
- ended 必须验证真实 ended 和用户播放意图，不可仅检查 paused（自然结束也为 true）；用户暂停立即撤销续播，旧回调与销毁后的迟到 Promise 不可恢复播放。
- 生命周期修复时前端 85 项（保留全部原 72 项）、Rust 13 项及构建/严格 Clippy 通过，真实 Edge Audio 开发服务器测试三轮通过；用户现已确认真实环境验收通过。恢复阶段一后的最新基线见第十三节。

## 十三、P3 阶段一恢复与响应处理（2026-10-07）

- 本轮用户批准统一契约、网易云响应处理、前端兼容/回归与开发模式验收。已实施，等待本轮人工验收，不得直接进入阶段二 V9/asset 或阶段三。
- MusicSourceAdapter 明确 clearAccount；accountStatus(ctx?) 过滤迟到结果，账号代际按平台区分。save/clear 是不可假取消的落盘提交，失败不失效旧缓存/状态，成功后的失效不依赖 UI mounted。
- 网易云 response.rs 先验证 HTTP/API 状态和必要字段，再映射 DTO。正常空搜索/无歌词/空歌单与账号、权限、服务、网络/超时、格式异常严格区分；禁止缺失 ID 默认 0、异常歌词或歌单当空成功。
- 保留 IPC 的 Result<T, String>，新增 `[kind] 文案` 分类前缀，前端显示去除前缀；新增 service/invalid_response。兼容原 endpoint、共享 Client、独立请求 ID 和取消。明确不可用的账号资源可尝试原 public outer 回退，其余错误不吞掉；拒绝错误页并保留 HTTPS 处理。
- 搜索/歌词/歌单/直链失败均过滤账号提交前的旧结果；旧失败不启动新账号下的回退。UI 成功保存清理旧搜索与网易云歌单，取消不显示失败。player.ts 仅补歌词取消错误过滤，第十二节生命周期规则全部保持。
- 原前端 85/Rust 13 项与断言保留，新增 20/10 项；当前前端 14 文件/105 项、Rust 23 项。npm test、npm run build、Cargo 顺序 test/clippy/build（offline/locked、严格 Clippy）全通过，既有 MSVC 提示仍存在。
- npm run tauri dev 已启动供人工验收；启动/进程响应不等于真实账号在线出声、歌词或原生亮暗视觉已验收。详情见根目录 PROJECT_SUMMARY.md 7.3 与 docs/P3_PLAN.md。本轮未生成安装包。

## 十四、账号有效性修复（2026-10-08，待人工复验）

- set_music_cookie 保留 IPC 名称/参数并改为 async。网易云先格式/关键 Token 检查，再用候选凭证调用轻量账号接口，含 body 总预算 5 秒；验证成功后才 Mutex 读改写及原子替换。网络等待不持有写入锁，失败旧文件/缓存/输入保持，不记录凭证或原始响应。
- 酷狗暂无可靠账号验证实现，新非空保存明确拒绝；不将格式或 tracking token 当成登录，不继续高级 API 逆向。已有配置保留，clear 不联网；read_cookie 不得为酷狗裸值补 MUSIC_U。
- 空白 save 返回失败，clear 为独立操作；两平台输入独立，等待保留且防重复，失败保留表单与值并显示 alert/Toast，成功只清空本平台。Toast 挂 document.body，层级高于播放器，亮暗主题均覆盖。
- 保留 105/23（含 85/13）与原断言，新增 10/8，当前前端 115 项/Rust 31 项；完整测试、两端构建和严格 Clippy 通过，既有 MSVC 提示保留。Rust 真实本地 HTTP/文件测试不等于真实账号端到端。
- tauri dev 保持运行；原生自动操作因检测到用户输入已停止，未记为通过，待用户人工复验。阶段二/三仍未授权进入；交接见根目录 PROJECT_SUMMARY.md 7.4。本轮未提交或生成安装包。

## 十五、阶段二第一步：V9 与扫描骨架（2026-10-08）

- 用户已确认阶段一验收通过，提交 `af96d6b`；已批准阶段二方案并要求先实现 V9/library.rs 扫描骨架。上文阶段一待验收/阶段二未授权描述为历史，最新范围以本节为准。
- V9 `add_music_library` 只追加 music_library_root/music_local_track/music_library_membership 与两索引，保留 V1–V8。三表为空也属正常，不代表初始化失败；不得从现有会话 Blob 伪造持久化条目。
- library_scan_folder / library_cancel_scan 为新增只读扫描 IPC；参数 requestId，事件 library_scan_progress 的 payload 使用 request_id。返回 persisted=false，候选 metadata_pending=true；文件名/stat 不是完整音频标签，不是导入成功。
- 扫描后台执行，不跟随子链接/junction/reparse point，canonicalize 最终路径作 key。任何错误/取消不返回部分成功；协作取消可能等待 OS 调用结束。任务按窗口和请求隔离，4 个并行任务、200000 条目、50000 音频候选上限。
- 本轮未实现正式导入事务、UUID 合并、完整标签解析、dialog、asset 配置/授权或管理 UI；保持网络取消、音乐 IPC、单例/HMR 与发布门禁。后续原子导入继续复用 SQL 插件 pool，不以当前只读骨架冒充已完成。
- 保留前端 115/Rust 31 项；新增 Rust 17，当前 115/48。完整测试、两端构建、严格 Clippy 均通过，MSVC 既有提示保留。tauri dev 保持运行，实际数据库只读核验 V9 success=1/三表存在；人工 UI 验收待用户确认。本轮未提交或打包。详见 docs/P3_PLAN.md 与根目录 PROJECT_SUMMARY.md 7.5。

## 十六、阶段二核心：原子曲库导入、受控 asset 与 UI（2026-10-08，核心已由用户确认，歌词续接见第十七节）

- 第一阶段已验收，V9/只读骨架已提交为 f4e1e30。用户本轮明确授权继续完整事务导入、受控 asset 播放和管理 UI/音源队列隔离；此前暂停/只读限制为历史，按本节和 docs/P3_PLAN.md 最新状态续接。
- library_import_folder 先后台扫描/Lofty 标签解析暂存和 stat/规范路径复核，再复用 SQL 插件 pool 在一个真实 transaction 合并 V9 目录/曲目/映射和缺失状态。path_key UPSERT 保留 UUID/added_at，重叠目录共享曲目；失败/提交前取消整批回滚，不提交 UI。ScanTasks.begin_commit 串行封闭取消窗口，提交开始后拒绝假取消；保持窗口/requestId 隔离及任务上限。
- 新增 picker/list/import/remove_track/remove_root/resolve/lyric IPC；Rust 原生 dialog chooser 不给前端新增通用 fs/dialog 权限。管理 UI 要先监听带 request_id 的进度，再 await persisted=true 后刷新/提示；busy、读代际和卸载清理保持。移除目录保留曲目，移除曲目清理本地队列，均不删除硬盘文件。
- tauri protocol-asset + assetProtocol.enable=true/scope=[]，csp:null 保持；仅通过数据库 trackId 校验/授权单文件。自定义 asset handler 同时检查核心 scope 与窗口/曲目可撤销登记，支持 GET/HEAD/Range；不使用 forbid_file，不开全盘/目录通配。convert_file_src 会简化 Windows verbatim 路径，URL 比对仅兼容该确切表示，实际读取仍校验规范路径，删除撤销/同路径重导入可再次授权。
- 同名 .lrc/.LRC 写 lyric_path，以受限 IPC 读取（同目录同名普通文件，最多 1 MiB，UTF-8/BOM、UTF-16 BOM、GBK）。缺失/空歌词显示暂无歌词，读取/格式错误不能伪装成无歌词。继续过滤迟到歌词，使用容器 scrollTop，点击 0 秒歌词允许 seek。
- netease/kugou/local 独立队列按 TrackRef.source 分组，标签决定队列显示与清空/删除目标，当前歌曲标音源。保持单 Audio、全局 HMR owner、媒体代际和暂停意图；本地同曲/暂停恢复不重新解析或重置 seek。不要通过页签切换 dispose 或新增播放器。
- 保留原 115/48 测试并增加 14/18，当前前端 15 文件/129 项、Rust 66 项，完整 npm test/build、Cargo offline/locked 顺序 test/严格 Clippy/build 通过；既有 MSVC linker_messages 保留。覆盖真实 SQL 写入后的失败/取消回滚、磁盘 DB 重开、去重/重叠/失联恢复、歌词、asset Range/撤销与 UI 队列。
- scripts/library-dev-smoke.mjs 用临时 WAV/LRC 在真实 tauri dev WebView2 验证导入、去重、失败/提前取消保持、中文空格路径播放/seek、歌词高亮/无歌词、单 Audio 暂停恢复、真实队列标签/分侧清空、撤销/重授权。仅清理自身条目与文件，账号不改；临时 localhost CDP 用于测试，保留当前 npm run tauri dev 窗口；检测到用户播放后停止界面操作，不为移除调试参数而打断播放，调试参数不写入项目配置。用户人工验收仍待完成，未提交本轮改动或生成安装包；未增加目录监听/路径迁移/自建本地歌单。

## 十七、本地歌词后加文件与刷新修复（2026-10-08，待重新扫描人工验收）

- 用户确认阶段二核心正常并提交0e03d03；LRC在导入后生成导致lyric_path为空，批准本轮修复。保留原library_lyric IPC/Rust直接读取，不新增迁移或扩大asset权限。
- library/lyrics.rs统一扫描/读取匹配：同目录同名LRC，扩展名/主体ASCII大小写兼容，中文/空格保持；目录规范路径不折叠，拒绝多候选、跨目录、错误类型/文件名、链接/junction。扫描每目录一次建索引，原事务写lyric_path；读取NULL/空白/失效路径可发现后加文件，不在读取时落盘。缺失/空LRC正常none，权限/编码/超限等错误保留。
- player歌词使用独立RequestScope、媒体+歌词代际过滤；切歌/停止/dispose取消。importFolder最终persisted=true后调用refreshLocalLyrics，即使面板卸载仍更新；失败/取消不触发。刷新等待/失败保留旧文本，成功替换，清理旧歌词错误；不动Audio/src、进度、队列或暂停意图，不对在线/会话Blob触发本地刷新。
- 保留129/66并新增5/7，当前前端15文件/134项、Rust73项，完整npm test/build、Cargo offline/locked顺序test/严格Clippy/build通过，既有MSVC提示保留。补测NULL/后加/混合大小写/中文空格/缺失目录/路径错误/junction/歧义、重扫稳定UUID与歌词增删、等待/失败/迟到结果/切歌/销毁/暂停seek及提交后的卸载刷新。
- 本轮tauri dev已启动；临时文件原生自动测试因检测到用户正在操作（空闲保护）中止。只读原生确认当前local音乐已解析3行歌词并高亮1行，readyState=4，数据库lyric_path尚为空，读取兜底已生效。保留用户窗口/播放，用户下一步点击“重新扫描”验证落盘与原位刷新；临时localhost CDP仅本次进程参数，不写配置。实现结束时已被用户提交为20f41f8，最新交接文档未提交，未生成安装包，交接见PROJECT_SUMMARY.md 7.7及docs/P3_PLAN.md最新节。
## 十八、P3 阶段二最终交接与在线歌词补充（2026-10-08）

- 用户已确认阶段二核心播放/seek/队列及本地歌词已通（0e03d03、20f41f8）。此前暂停/待验收为历史；当前完成 V9 三表、扫描标签提取、单事务导入/去重/回滚、管理 UI、受控 asset 播放、音源队列隔离及后加 LRC/重扫原位刷新，详见 PROJECT_SUMMARY.md 7.8 和 docs/P3_PLAN.md 最新节。
- 本地歌词每次先读受限 library_lyric，明确 none 后才按标题搜索网易云；标题严格规范化匹配、已知歌手交集、时长容差 max(3秒,2%)，只用唯一候选。无标签支持“标题 - 歌手”文件名；缺失/歧义继续暂无歌词，权限/编码/网络/账号错误保留分类。在线歌词匹配不改变本地 TrackRef、音频 URL、队列或暂停状态，沿用现有歌词解析、高亮/滚动和 RequestScope 取消过滤。
- 可重建歌词缓存 wb_local_lyric_cache_v1 使用 localStorage，按 TrackRef/标题/歌手/时长区分，7天 TTL、最多64项、单项128000字符、序列化总量1000000字符。空结果仅内存60秒、错误不缓存，存储损坏/满额不阻塞音乐；本地 LRC 总优先，成功网易云账号提交清理缓存，旧账号/取消结果不可写缓存。业务持久化仍为 SQLite，不新增迁移或扩大 asset scope。
- 保留原134/73并新增8项前端边界回归，当前16文件/142项前端、73项Rust。npm test/build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked 全通过，既有 MSVC linker_messages 保留。单 Audio/HMR owner/媒体代际/暂停不续播契约继续保持。
- npm run tauri dev 已重新启动并保留，真实 WebView2 只读调用验证登记曲目在线歌词（85行）、缓存落盘和新服务实例复用，不操作用户播放/队列或修改曲库；新增在线补充 UI 由用户人工复验。本轮不生成安装包。
- 系统 TEMP 未发现 wb-library-native-/core-/scan-目录残留；wb-library-capture.mjs、wb-library-light.png、wb-library-dark.png 三个临时文件删除被自动安全策略拒绝（blocked by policy），仍保留。项目测试和用户文件未删除；本轮在线歌词与交接改动尚未提交。
## 十九、在线歌词匹配日志与重试（2026-10-08）

- Good Things/NINE PERCENT实际本地时长299389ms、无LRC；网易云HTTP200/code200返回正确候选2106744532/299349ms，歌词code200/4098字符/134个时间标记。修改前播放器已显示并缓存歌词，先前失败未复现；勿将猜测当成403/签名/存储失败结论。
- Rust仅debug打印搜索关键词、HTTP状态/原始响应体与歌词ID/code/字符数；不记录Cookie、请求头或账号响应。前端开发控制台记录候选/选择/元数据、缓存命中及persisted/memory/skipped结果。保持共享Client、User-Agent、Referer、配置Cookie与分类错误。
- 自动匹配最多3个去重关键词：标题→标题＋歌手→清理标点/描述括号标题；保留Live/版本/翻唱等标记，仍要求歌手/时长/唯一候选，同一ID不重复读歌词。手动重新加载歌词绕过正向/60秒空缓存，本地LRC仍优先；UI加载期禁用/提示，无结果明确暂无匹配。歌词独立RequestScope/代际、旧文本保留、唯一Audio/seek/暂停/队列保持；迟到finally不能修改新歌曲加载状态。
- 保留142/73新增5/1，当前16文件/147项前端、74项Rust，完整npm test/build、Cargo offline/locked顺序test/严格Clippy/build通过，既有MSVC提示保留。实测原生MusicService强制重试成功并有HTTP原始日志，npm run tauri dev重新启动保留，等待UI人工复验；未提交/打包，不扩大asset scope或新增迁移。交接见PROJECT_SUMMARY.md7.9/docs/P3_PLAN.md最新节。

## 二十、网易云服务诊断与搜索/HMR 稳定性（2026-10-09，已验收；收尾见第二十一节）

- 本轮用户批准六点修复，已先保存检查点82babb3；当前修复未提交。此前147/74保留，新增8/4，最新前端16文件/155项、Rust78项、npm test/build及Cargo offline/locked顺序test/严格Clippy/build通过，既有MSVC提示保留。最新交接以PROJECT_SUMMARY.md7.10和docs/P3_PLAN.md本节为准。
- 搜索POST、歌词GET和共享Client/超时保持；直链POST br=128000携带保存Cookie。debug关联日志打印方法/URL/参数/脱敏Header和分类前的原始响应，凭证/CSRF不得明文，账号响应不记录，outer不读取音频体。HTTP状态和JSON业务码区分；405/429新增upstream_rejected，账号过期、空地址和歌曲404分别提示，空地址不成功。指定Live ID3398250080仍HTTP200/顶层200/歌曲404/null，不能保证无VIP标签可播放。
- 仅本地无LRC后的在线匹配将远端拒绝/权限/不可用降级，后台匹配冷却60秒且最多一个有效任务；手动重试不绕过服务冷却，始终先检查LRC。网络/账号/格式和本地读取错误仍显式失败；主搜索、在线歌词、音频解析独立。账号成功提交清理冷却，取消/旧账号不能缓存或污染新冷却；刷新降级保留旧歌词，不动Audio/seek/暂停/队列。
- 各平台独立保存搜索词/结果；切标签和面板开关不清结果，失败保留上次成功结果并标明关键词。HMR全局Symbol只移交纯队列/各源索引/当前源，旧Audio仍释放，新实例不加载或续播；用户明确点击再播放。禁止保留旧Audio/监听/Promise/播放意图，队列不跨应用重启持久化，普通面板关闭不dispose。
- npm run tauri dev保留。原生临时文件验证本地播放/seek/LRC/重扫刷新/队列隔离/失败取消回滚/授权撤销重建通过并清理自身条目；只读请求确认搜索30条、Good Things歌词4098字符、128000请求与脱敏日志。检测用户操作后停止界面/原生HMR试验，只读观察在线播放readyState4/70行歌词/无媒体错误，HMR单元回归通过，原生完整HMR因使用中保护跳过。临时CDP只在本次进程，不改配置、V9或asset权限，待用户听感/UI复验。

## 二十一、P3 阶段二已完成并验收通过（2026-10-09）

- 用户确认人工验收完全通过，验收实现提交80cda46；当前阶段二已完成并验收通过，历史待验收/暂停描述不再阻塞。完整成果及踩坑记录见根PROJECT_SUMMARY.md7.11和docs/P3_PLAN.md“阶段二验收收尾与开发参考”。
- 收尾移除前端临时候选/缓存console.debug及后端原始响应/表单/完整最终URL转储，保留仅debug启用的请求编号/方法/URL/脱敏Header、HTTP与JSON业务码/音频地址是否存在/数量摘要。禁止恢复凭证、歌词全文或签名URL常驻打印；release不启用诊断模块。
- HTTP200和顶层code200不等于歌曲可播：data内404/null应明确unavailable，不误报账号过期、不缓存空URL；128000不能解除资源限制。仅本地在线歌词补充在远端拒绝时降级，冷却60秒/单有效任务/手动重载，本地LRC始终优先；账号/网络/格式/本地读取错误不可静默吞掉，旧请求不能污染缓存/冷却，主搜索独立。
- 后加LRC共享安全匹配，重扫事务落盘再刷新；SQLite必须Rust同连接真实事务。asset单文件与可撤销登记保持，Windows简化verbatim路径只兼容精确表示，不用forbid_file阻断重新授权。各音源搜索/队列独立，HMR只移交纯数据、不保留Audio/播放意图，普通面板关闭不dispose。
- 保留155/78并新增1项日志摘要测试，最新前端16文件/155项、Rust79项，完整测试/两端构建/严格Clippy通过，既有MSVC提示保留；tauri dev继续运行，本轮收尾未提交/打包。可复用烟测脚本和全部测试保留，无自建测试目录残留；TEMP三文件wb-library-capture.mjs、wb-library-light.png、wb-library-dark.png再次精确删除被自动安全审批拒绝（blocked by policy），仍保留，不得记录为已删除。

## 二十二、P4.1 系统托盘与全局媒体键（2026-10-09，待人工验收）

- 用户已确认方案并授权实施；检查点4d06af5，父提交690380b包含P3收尾。按配置→托盘→媒体键→前端桥接→回归测试实施，详见docs/P4_PLAN.md；根PROJECT_SUMMARY.md7.12记录本轮结果。
- Tauri开启tray-icon并保留protocol-asset，桌面tauri-plugin-global-shortcut锁定2.4.0；窗口显式label=main，CSP/asset/V9/构建hook不变，不新增前端快捷键注册权限或npm插件。
- system_integration.rs管理托盘、关闭隐藏、恢复和显式退出；仅托盘就绪时拦截main关闭，退出解除快捷键，失败报告并保留可退出路径。媒体键仅Pressed，冲突逐项可见。
- 托盘/媒体键统一带session/sequence事件，SystemControls只调用既有player.toggle/prev/next。player.sub回传实际状态，session/version过滤迟到；跨StrictMode/HMR串行连接/同步/清理，仅一份桥接监听，不新建/销毁Audio，不改变P3播放/取消/歌词契约。原生菜单和控制发送均在事件循环线程，避免锁等待与乱序。
- 保留155/79，新增16/10，最新前端17文件/171项、Rust89项；完整测试、两端构建、严格Clippy全部通过，既有MSVC链接器提示保留。tauri dev已启动并保留，真实WebView2桥接与静音Blob单Audio加载通过，测试队列/Blob已清理，无数据库/账号写入。
- 原生工具不支持媒体键，关闭按钮自动点击坐标不可用，窗口布局变化后停止自动输入；托盘菜单/关闭隐藏/实体后台媒体键/退出仍待用户人工验收，不得记为通过。临时CDP19223只在本次进程参数，不写配置；可复用scripts/system-dev-smoke.mjs保留。本轮未提交、未生成安装包。

## 二十三、P4.1 普通键盘与焦点修复（2026-10-09，待人工复验）

- 用户批准修复，已先将P4.1实现保存为bb09bdc；根文档另存工作区.codex-checkpoints/p4-keyboard/。当前普通键盘修复尚未提交，未生成安装包。详见docs/P4_PLAN.md最新节、根PROJECT_SUMMARY.md7.13。
- Rust只注册Media*，此前前端无Space/Arrow映射；真实修复前复现聚焦列表按钮Space打开队列、不切换播放，ArrowRight不切歌。不得将全部现象猜测为Rust延迟。
- PlayerKeyboard/usePlayerKeyboard仅在播放器打开时，以window非passive捕获keydown/keyup接管无修饰空格/左右键，先preventDefault/stopPropagation再调用唯一player.toggle/prev/next；keyup只阻断，不重复执行，长按去重，window blur清理。无主动focus/blur，保留焦点和Tab/Enter。
- input含搜索/密码/range、textarea/select、contenteditable、ARIA编辑/滑块/组合框、dialog、Shadow DOM按事件路径与activeElement豁免；保留文本空格/光标/滑块seek、IME与组合快捷键。Media*仍仅Rust路由，不重复绑定，不新建或销毁Audio。
- Symbol唯一键盘owner、幂等清理与HMR模块内owner管理，旧dispose不得删除新owner。关闭面板只释放普通键盘监听，继续播放。保留171/89，新增24前端，最新18文件/195项前端、89项Rust，完整测试/两端构建/严格Clippy通过，既有MSVC提示保留。
- tauri dev运行且修复已通过HMR加载；原生只读确认恰好一份keydown和keyup捕获监听。发现用户45首本地队列正在播放，原生默认行为/HMR输入烟测按空闲保护中止，未操作播放或队列，等待人工复验。可复用scripts/player-keyboard-dev-smoke.mjs已语法检查，需要空队列/无src；CDP19224仅本次进程参数，不写配置，不修改业务DB或账号。


## 二十四、P4.2 本地曲库体验增强（2026-10-09，已实施，待人工验收）

- 用户批准SQLite-only元数据编辑、人工编辑标记、路径/大小/修改时间去重方案，按单曲操作→元数据编辑→播放器同步→去重统计→回归验证实施。检查点dbd90c5（基于13f2b69）；仓库外PROJECT_SUMMARY.md/AGENTS.md备份在工作区.codex-checkpoints/p4-2-20261009/。
- 单曲操作按钮提供“在文件夹中打开”“详情/编辑”“移除曲目”。library_reveal_track仅接收trackId，从数据库读取并复用asset::readable验证最终规范路径和普通可读文件，再调用现有opener定位；不新增任意路径IPC或前端文件权限。动作容器阻断click/doubleClick冒泡，避免误触行播放。移除复用原事务、asset授权撤销和player.removeLocalTrack，不删除硬盘文件。
- V10仅追加music_local_track.metadata_edited（0/1，旧记录默认0），V1–V9 SQL/描述/顺序保持；原迁移断言保留并独立补测V10。library_update_metadata在LibraryState.mutation锁内用真实事务写标题/歌手JSON/专辑及标记，提交后返回完整记录；标题非空、长度/控制字符/歌手数量校验，trim、歌手去空去重、空专辑为NULL。后续重扫保护人工修改的三个字段，继续更新时长、文件属性、可用性、LRC和目录关联。仅写SQLite，不写ID3或其他音频标签。
- 编辑成功才刷新列表/搜索/本地队列及当前显示；即使面板卸载也同步持久播放器。player.updateLocalTrackMetadata只改元数据/歌词作用域，不改唯一Audio、src、seek、媒体代际或暂停/播放意图；映射覆盖迟到的旧播放解析信息，旧歌词请求取消后不得覆盖新结果。在线曲目和会话Blob保持原样，HMR仅移交纯队列且不自动续播。
- LibraryDialog通过portal在播放器上方呈现，聚焦编辑框、Tab循环、Escape取消、关闭恢复原焦点；保存期间禁止重复提交/取消，焦点保留dialog容器。沿用P4.1的dialog/input/textarea/IME豁免，不注册额外播放器键盘监听。
- ImportResult保留root_id/track_count/persisted并增加added_count/updated_count/duplicate_count。同规范路径+大小+毫秒mtime相同计重复，属性变化计更新，新路径计新增；不同路径的相同内容不合并。重复跳过新记录创建，但仍处理目录关联、失联恢复、扫描标签和LRC，保留UUID/added_at；全部统计与合并在同一真实事务内完成，仅提交成功后显示“检测到 X 首重复歌曲，已自动跳过”。取消/失败不弹成功提示。
- 保留195项前端/89项Rust，新增14/8；最新前端19文件/209项、Rust97项。npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked全部通过；既有MSVC linker_messages保留。未新增Cargo/npm依赖，tauri.conf.json、capabilities、两个lockfile和受控asset范围保持。
- npm run tauri dev已启动并保留。scripts/library-experience-dev-smoke.mjs真实WebView2验证临时中文/空格路径WAV/LRC、SQLite编辑/多歌手、重扫保留、重复弹窗、真实CDP Space/左右键输入、单Audio/seek/暂停、亮暗主题样式及移除保留文件全部通过；只清理自身数据库条目/目录和临时文件，无wb-library-experience-*残留，账号和原有曲目未改。localhost CDP19225仅本次进程参数，不写项目配置。Explorer实际选中文件、用户曲目操作和视觉/听感最终验收留给用户。本轮实现未提交、未生成安装包。

人工验收：打开播放器→本地曲库，编辑一首歌的三个字段并重新扫描/重启确认保留；播放或暂停后编辑，确认进度/状态稳定；编辑和搜索中输入空格/移动光标不触发播放；重复导入确认提示数量；点击定位确认Explorer选中文件；移除后确认索引/队列消失而硬盘文件保留。不同路径副本允许独立登记。


## 二十五、P4.2 跨路径元数据去重修复（2026-10-09，待人工复验）

- 用户复现复制并改名的MP3跨路径重复入库，授权直接优化；修复前检查点3c266cf保存全部初版P4.2，仓库外文档备份在工作区.codex-checkpoints/p4-2-dedup-20261009/。初版“不同路径副本允许独立登记”仅为历史规则，本节优先。
- 新增library/dedup.rs，真实导入事务内预建已有曲目特征索引，并加入本批已成功新增的曲目。仅新路径检查标题、歌手集合、精确毫秒时长、专辑完全一致；歌手trim/去空/排序去重，标题/专辑trim且区分大小写，空专辑视为同类。缺少标题、有效歌手或正时长不猜测跨路径重复，沿用路径判断；专辑不同或时长不同（含1ms）允许共存。
- 同目录改名、不同目录导入以及同批首次导入均去重；先为本次扫描中已登记的原路径建立特征，避免“(1)”排序在原文件前时占用原记录。人工修改过元数据时同时利用本次原文件扫描标签识别副本，不覆盖人工编辑。其他目录的候选原记录需仍指向规范可读文件；失联原文件不阻止其唯一存活副本导入。
- 命中副本只增加duplicate_count并继续进度/取消检查，不创建曲目、目录映射或asset授权，不改原曲目UUID/路径/人工字段，不删除硬盘文件。旧路径仍按原流程更新状态、LRC和关联。已有重复数据库记录不自动清理；复测先“从曲库移除”旧副本记录，再扫描其现有文件。
- 沿用提交成功后“检测到 X 首重复歌曲，已自动跳过”的弹窗；失败/取消保留原数据库且不显示成功。统计仍包含同路径未变的已登记项，因此重扫数量可包含原曲目和副本。
- 保留209/97，新增1项前端和5项Rust回归，最新前端19文件/210项、Rust102项；完整npm test/build、Cargo offline/locked顺序test、严格Clippy、build均通过，保留既有MSVC linker_messages。无新依赖、迁移或权限变化，播放器和ID3写入策略保持。
- npm run tauri dev原窗口经后端热编译已加载修复并保留。scripts/library-dedup-dev-smoke.mjs真实WebView2使用自建带RIFF标签的WAV验证改名副本跳过、原UUID稳定、不同专辑/时长共存及重扫成功弹窗；临时数据库条目和wb-library-dedup-*目录全部清理，原有曲库/账号未改。MP3复制实际听感/UI由用户复验；本轮修复未提交、未打包。

## 二十六、P4.3 专辑封面与 Windows SMTC（2026-10-09，待人工验收）
- 用户已确认P4.1/P4.2验收通过，并批准P4.3；检查点82bb611（基于509e094），根文档备份在.codex-checkpoints/p4-3-20261009/。本轮实现尚未提交、未打包，完整设计/踩坑/验收见workbench-tauri/docs/P4_PLAN.md最新节。
- V11追加cover_key/cover_source/cover_edited，独立于metadata_edited；旧记录需重新扫描提取封面。Lofty提取内嵌正面优先，再同名/cover/folder JPEG/PNG；10MiB/1600万像素/最长512px，坏图警告与默认黑胶降级。UUID图片由应用管理，先原子文件暂存再真实事务提交引用，失败/取消清理新图，人工封面重扫保留；去重规则保持P4.2。
- 编辑弹窗Rust chooser+窗口/曲目绑定临时token，取消/卸载清理，保存与标签同事务。独立封面RequestScope/代际和异步decode/淡入，封面不阻塞音频；单Audio/HMR/seek/暂停/队列/歌词边界保持。受控asset单文件授权增加资源种类及image/png，不扩大scope/CSP/capabilities。
- image0.25.10仅JPEG/PNG，Windows绑定0.62.2与Tauri HWND一致。原生SMTC扩展现有session/version桥，文字先更新、封面后台按Rust本地文件更新；成功后Media*只走SMTC，失败保留全局快捷键回退，Play/Pause幂等。旧封面任务取消/版本过滤和缓存清理；无新增npm依赖。
- 保留210/102，新增11/14，最新前端20文件/221项、Rust116项；完整npm test/build及Cargo offline/locked顺序test/严格Clippy/build全通过，既有MSVC链接器提示保留。
- tauri dev保留。自建临时WAV/PNG真实WebView2烟测通过512px受控图片、无图、播放readyState4、seek/暂停和重扫刷新；Windows只读确认SMTC标题/状态。检测用户播放后停止界面自动操作并仅清理自身测试数据，保留用户播放。系统缩略图视觉/实体媒体键/手动chooser/亮暗主题人工验收待完成；CDP19226仅本次进程参数、不写配置。
## 二十七、P4.4 布局第一步与全屏视觉修复（2026-10-09，待人工验收）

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


## 二十八、P4.4 第二步：V12 与歌词体验（2026-10-09，待人工验收）

- 用户确认将退出全屏按钮移到左上角后继续其他任务；第一步已验收并保存检查点d4d8def。本轮仅实施已批准第二步；第三步本地歌单/M3U、第四步黑胶/唱针/封面骨架屏仍待逐步推进。第一步历史“不能进入第二步”限制已被本次授权取代。
- V12追加playlists、playlist_tracks、music_lyric_cache、music_lyric_overrides，V1–V11 SQL不变。歌单项保留快照和本地路径，删除曲库记录SET NULL、删除歌单CASCADE；仅建表，尚无本地歌单操作界面。迁移前已用sqlite3.backup生成一致性备份并确认integrity_check=ok：工作区.codex-checkpoints/p4-4-step1-20261009/workbench-before-v12.db；不可将旧数据库直接覆盖运行中数据库。
- 歌词优先级为手动绑定→本地同名LRC/原音源→SQLite自动缓存→网易云唯一候选。网易云原歌词明确none才按歌名+歌手补充搜索；继续校验歌手、版本、时长及歧义，网络/权限/读取错误保持分类。酷狗跨源播放的人工绑定保存到原请求TrackRef，刷新使用已解析音源，不改变音频身份。
- 自动缓存7天、64项、单项128000字符、正文总量1000000字符；SQLite写入与淘汰在真实单事务中完成。账号成功提交清理自动缓存并递增数据库代际，旧账号结果不能重新写入；清理失败保留wb_lyric_cache_reset_pending，后续缓存读取前重试。手动绑定不随账号重置删除；空结果/错误不持久化。旧wb_local_lyric_cache_v1逐曲验证迁移，原到期时间保持，SQLite确认写入成功后才移除旧条目。
- 在线/本地共用“重新加载歌词”和“匹配 / 导入歌词”。手动搜索→候选预览→明确使用，原生Rust对话框读取UTF-8/BOM、UTF-16 BOM、GBK普通LRC（1MiB/128000字符上限），预览后才提交；恢复自动匹配仅删除目标绑定。失败保留原歌词/预览，保存期间切歌或关闭面板不能刷新新歌；显式提交不能假取消。不新增通用文件权限或任意路径读取IPC。
- LRC过滤空字符串和纯.../…占位，正文省略号保留，间奏沿用前句高亮。稳定字号+transform/透明度过渡避免排版跳动；容器scrollTop用360ms动画，手动滚动暂停2.5秒后恢复，切行/切歌/卸载取消旧动画，窗口变化重新定位，尊重reduced-motion。不使用scrollIntoView，不修改唯一Audio/src/seek/队列/暂停意图/HMR所有权。
- 用户追加去掉进入播放器后的最右侧滚动条：播放器可见时用CSS :has锁定html/body外层滚动，舞台隐藏滚动条但保留窄窗口内部滚动；收起播放器自动恢复页面滚动，歌词/队列/曲库内部滚动保持。浏览器验收增加实际computed style和关闭恢复断言，未改播放逻辑。
- 保留原231/116（含221/116），新增17项前端、9项Rust，当前23文件/248项前端、125项Rust。npm test -- --maxWorkers=4、npm run build、Cargo offline/locked完整test/严格Clippy/build通过，既有MSVC linker_messages保留。旧V11版本断言定位第11项以允许追加V12，旧业务/迁移断言保持。未新增依赖、修改lockfiles或扩大asset/capabilities。
- scripts/layout-browser-smoke.mjs增加退出全屏左上角检查，亮暗400–1920px、歌词长句、玻璃胶囊、抽屉避让和单Audio浏览器验证通过。scripts/lyrics-dev-smoke.mjs在真实tauri dev WebView验证实际V12/FK、缓存、绑定、恢复、非法输入保留及旧代际拒绝，仅创建/清理UUID测试行，不改变播放/队列/账号/曲库。只读发现47首local队列且正在播放，停止原生界面操作；npm run tauri dev保留，第二步等待用户人工歌词体验验收，再进入第三步。原生LRC文件选择由用户验收，编码/大小边界已有真实文件单元回归。未打包或提交第二步。


## 二十九、P4.4 第三步：侧栏居中、本地歌单与 M3U（待人工验收）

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


## 三十、P4.4 亮色主题与歌词定位回归修复（2026-10-10，待人工复验）

- 用户报告亮色Agent历史按钮白底浅字、播放器固定深蓝与本地曲库白面板割裂，以及亮暗模式当前歌词滚出视口。本轮暂停第四步视觉功能，只修复回归；修改前第三步保存检查点c6e1b76，根文档备份在.codex-checkpoints/p4-4-theme-lyrics-20261010/。
- 原因：Agent深色玻璃抽屉继承亮主题btn-soft浅底；播放器背景和歌词/按钮色为固定深色模式值，而曲库使用页面主题；歌词offsetTop属于舞台offsetParent却当成滚动容器内部坐标，普通模式行还可能Flex压缩。视频可见当前高亮离开列表；修复前真实浏览器垂直中心偏差约147px。
- Agent抽屉内历史/周报/上传/语音按钮与输入框使用深色玻璃表面的文字和悬停变量，保持原抽屉主题和功能。亮色播放器普通/全屏改白色玻璃基调，文字/歌词高亮用深蓝，搜索、队列、曲库、歌单、账号及portal音乐弹窗/右键菜单同一配色；24px面板圆角、边框和柔影保留，底部胶囊760px/999px/40px及30px高斯玻璃和50px阴影保持。全屏封面背景在亮主题降至12%透明度，避免重新变暗；暗主题曲库也融入原深色玻璃。
- 歌词改用行/容器getBoundingClientRect相对差加自身scrollTop，边界钳制，仅滚歌词容器；所有模式行flex:0 0 auto并允许长句换行。根据实际clientHeight增加上下半视口留白，使首/末句也可居中。ResizeObserver观察歌词容器和当前行，处理曲库/抽屉/工具提示/窗口尺寸及换行变化，卸载取消observer/帧/计时器；切歌清除旧手动浏览等待。保留360ms平滑过渡、用户手动滚动暂停2.5秒、间奏保持前句、点击0秒seek与reduced-motion。
- 保留原257项前端，增加普通/全屏2项真实坐标系和容器尺寸变化回归，现24文件259项全部通过；npm run build通过。既有布局观察器测试改为模拟所有observer回调，本地LRC滚动测试补真实rect/scrollHeight几何，原高度/190px滚动/唯一Audio/seek断言保持。Rust代码、数据库、IPC、队列和player.ts无行为改动；Rust134/严格Clippy/构建为第三步已通过基线，本轮无需重跑后端。
- scripts/layout-browser-smoke.mjs先复现约147px偏移，再增加普通首/中/末句、全屏长中文/连续英文、亮暗400–1920px、抽屉、实际曲库面板及Agent历史可读性验证；当前行中心误差不超过2px。带封面亮色背景和歌单portal亮暗验证通过，截图已查看。此前浏览器测试只断言歌词水平边界，没有发现垂直偏移；本轮补齐该缺口。scripts/layout-dev-smoke.mjs read增加无歌词正文的可见性/中心偏差测量。
- npm run tauri dev此前已退出且无桌面进程，本轮重启并保留当前窗口；临时CDP19227/独立profile只在进程环境。只读确认用户47首本地队列正在播放、当前高亮可见，不自动切页/切歌或修改用户数据；原生视觉/听感仍由用户验收。未打包、回归修复未提交；第三步及本轮修复待验收后再推进第四步。


## 三十一、P4.4 第四步：全屏封面氛围与唱片视觉收尾（2026-10-10）

- 用户要求亮色全屏恢复与暗模式相同的封面氛围，并明确授权完成后继续剩余任务；本轮先保存上一轮回归检查点cc00d45，再实施第四步。此前等待第四步授权的描述由本次继续指令取代；P4.4四步功能均已实施，最终原生视觉/听感仍待人工验收。
- 亮主题白色玻璃规则仅作用于普通播放器；全屏亮暗统一封面背景blur(70px)/brightness(.42)/saturate(1.3)、浅色文字和深色玻璃抽屉。此决定取代7.21中亮色全屏白底/12%封面背景；普通模式、曲库及音乐portal弹窗的白色玻璃保持。底部760px/999px胶囊、40px留边、30px玻璃和50px柔影保持。
- AlbumBackdrop使用player.coverUrl，与唱片共享实际封面来源，本地受控asset也参与氛围适配。独立Image.decode后才显示，切换身份立即移除旧背景，迟到结果忽略；无图/坏图回退深海蓝背景。CoverImage明确loading/ready/empty/error，加载期间显示蓝色呼吸渐变与提示，失败/无图显示柔和占位；尊重reduced-motion，解码和动画不等待或重载音频。
- VinylRecord增加同心沟槽、边缘高光、固定反光层与中心轴阴影，唱片/封面旋转，外侧反光和唱针保持独立。SVG唱针播放时1.1秒落针并轻微回弹、暂停时0.7秒抬针；装饰层pointer-events:none，不新增Audio/IPC/定时器。补齐普通唱片容器宽度，避免百分比固有尺寸使唱片缩小。
- 浏览器缩放补查发现旧半视口padding会撑住缩小前的高度，导致歌词视口越过舞台。改用滚动容器内::before/::after占位，保留首末句居中；极窄全屏去除600px固定最小高度。新增实际歌词视口必须位于舞台内的断言；保留rect相对坐标、ResizeObserver、360ms平滑滚动/2.5秒手动浏览及长句换行。
- 保留259/134（含221/116），新增1项背景快速替换/迟到decode/失败降级及Audio/src/seek/暂停/队列保持回归，扩展封面加载/失败断言；当前前端24文件260项、Rust134项全通过。npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过。首次沙箱校验因临时模块ENOENT/路径canonicalize及Tauri OUT_DIR缺失不能完成，使用批准的普通进程重跑通过；既有MSVC linker_messages与增量缓存hardlink复制提示如实保留，未屏蔽警告。
- scripts/layout-browser-smoke.mjs真实Edge隔离模拟IPC验证加载/失败占位、落针/抬针与reduced-motion、唱片尺寸、亮暗400–1920px封面背景、长句/歌词视口边界、抽屉/胶囊/单Audio/seek；scripts/playlists-browser-smoke.mjs亮暗歌单与portal检查通过，截图已查看。npm run tauri dev此前进程退出，本轮确认无应用/1420后重启并保留；只读曾确认用户47首本地队列正在亮色全屏播放、封面ready/唱针engaged、当前歌词可见且中心误差小于1px，随后用户收起并暂停，未自动操作用户界面或播放。
- root/仓库AGENTS、PROJECT_SUMMARY与P4_PLAN已更新，修改前文档备份在.codex-checkpoints/p4-4-step4-20261010/docs-before。临时CDP19227/独立WebView profile仅进程环境，未新增后端行为、数据库迁移、依赖、lockfile或权限。本轮改动未提交，未生成安装包；最终人工检查亮色全屏随封面变化、普通白色玻璃、切歌加载与歌词缩放、暂停/恢复唱针及歌单/M3U原生对话框。


## 三十二、P4.4 亮色中性透明玻璃续修（2026-10-10）

- 用户要求亮色侧栏返回键无底色、全屏退出键无蓝色且更透明、右侧歌单改白色玻璃、全局胶囊和侧栏更通透。本轮前保存第四步检查点dc84804；只修改ui.css与隔离浏览器验证脚本，不改播放器/歌词/队列/导航层级/应用自定义逻辑。
- 参考https://github.com/rdev/liquid-glass-react的低雾度、边缘高光、柔影与内容保持清晰的视觉处理，用现有CSS实现；没有引入组件依赖或宣称具备其SVG折射/弹性效果。亮色双轨侧栏使用中性白色32%→14%玻璃、12px blur/140%饱和度、内侧高光和柔影，标题/图标/分类数量改深色；返回箭头默认及悬停均透明无底色、2px描边，铅笔功能和键盘焦点保留。
- 亮色全屏退出键白色约4.5%底色/8px blur与中性边框，无蓝色填充；播放队列和我的歌单在普通/全屏共用白色82%→62%玻璃、18px blur和深色文字/次级灰字。全屏歌单入口也去蓝底。亮色普通/全屏/全局播放胶囊统一3.5%白色底色、14px blur/140%饱和度及50px高斯柔影；暗模式原有深海蓝、30px播放玻璃保持，24px抽屉/999px胶囊、40px底部间距及抽屉互斥/避让保持。
- 减少透明效果时，新增侧栏/抽屉/全屏退出键使用实色并关闭模糊；只限定亮主题，未把白色覆盖到暗模式或全屏封面氛围。浏览器检查发现:is中的按钮分支提高了歌手文字选择器权重，已拆出歌手规则并核对次级对比度。
- npm test -- --maxWorkers=4保留24文件260项全部通过，最终npm run build与git diff --check通过；Rust代码没有差异，134/严格Clippy为第四步已验证基线，本轮不重复后端全量检查。scripts/layout-browser-smoke.mjs补亮色中性材质、返回键透明/悬停/折叠、全屏退出键、白色队列和低透明设置断言，亮暗400–1920px/歌词几何/抽屉避让/真实单Audio与seek全部通过；scripts/playlists-browser-smoke.mjs补全屏白色我的歌单与减少透明效果验证，亮暗CRUD/右键/M3U预览通过，截图已查看。
- npm run tauri dev已重新启动（此前无应用/1420端口），进程响应正常，保留人工验收。原生只读确认六入口顺序及空闲状态，没有自动切页/播放或改用户数据；视觉和听感最终由用户验收。临时CDP19227/独立WebView profile只在本次进程环境，未新增依赖/lockfile/迁移/权限，未打包。本轮材质续修尚未提交，修改前文档备份在.codex-checkpoints/p4-4-clear-glass-20261010/docs-before。
## 三十三、P4.5 第一步：亮色玻璃材质与侧栏图标（2026-10-10，待人工验收）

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

## 三十七、P4.5 背景遮挡/播放器占位与品牌图标修复（2026-10-11，待人工验收）

- 用户明确授权立即修复。先保存完整工作区补丁、未跟踪文件和根文档，备份在 `.codex-checkpoints/p4-5-background-brand-fix-20261011/`，HEAD 仍为42dd333；没有提交或覆盖上一轮成果。上一轮7.27/第三十六节的全局蒙层方案已被本轮要求取代。
- 根因：BackgroundSurface渲染86%亮暗全屏scrim；App.css两处 `.mp-mask > *:not(.mp-bg)` 将背景覆盖为relative并参与flex布局。移除scrim DOM/CSS，两处旧规则排除custom-background；app背景fixed/inset0/z-1，player背景absolute/inset0/z-1，宿主isolation:isolate保证负层仍可见。图片/视频保持opacity1、无filter/backdrop-filter、object-fit:cover，无全局染色或模糊。只对顶部标题、歌词/歌曲信息提供局部对比底色；默认背景和既有限定范围玻璃不变。
- AppBrandIcon使用本地11品牌映射：爱奇艺/优酷/腾讯视频/QQ音乐/酷狗为官网彩色favicon；哔哩哔哩/网易云为Simple Icons SVG，DeepSeek/ChatGPT/Kimi/豆包为Lobe Icons SVG。来源、固定提交和许可在public/brands/README.md；不增加包依赖或运行时网络。Kimi白色标记配黑底、ChatGPT黑色标记配白底，原18/19px尺寸保持。新建同名常用应用也识别品牌；被替换的内置项仍走分类回退，损坏图片回退分类图标。
- 管理应用的添加/编辑均可上传PNG/JPG/WebP（最多2MiB、4096单边），解码后居中缩至96×96 PNG（最多100000字符）保存为可选iconData；上传优先、可恢复默认，未知自定义应用保留分类图标。异步解码支持取消/超时/卸载清理，保存等待处理完成；wb_apps旧结构兼容，加载拒绝远端/主动SVG图标值。saveApps失败不提交React状态，表单保留并提示，防止图片触发存储配额后假成功。
- 最终前端29文件296项（保留290项基线，更新与当前要求冲突的蒙层/线性图标断言并新增6项），npm run build通过；Rust140项、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过，既有MSVC linker_messages保留。本轮不改Rust/IPC/权限/数据库迁移/音乐引擎/锁文件。
- scripts/background-brand-browser-smoke.mjs在隔离Edge/模拟IPC验证11个本地图标均解码成功，实际上传/保存/重载/恢复；亮暗主题、640/1280/1920宽度的普通/全屏，添加背景前后stage/record/lyric/bar几何完全一致，背景覆盖整个视口且无滤镜/透明度/额外子蒙层，Audio对象/src/12秒seek/暂停和队列不变。另以临时真实WebM验证同一video元素层级/静音循环/减少动态效果暂停；不等于后端MP4编码接受或真实用户文件验收。截图在备份visual/并已查看；原layout脚本仅同步品牌选择器，本轮不声称全量旧脚本重跑。
- 复用正在运行的npm run tauri dev，Vite热更新展示当前修改；保留用户窗口/播放/曲库/账号，不自动操作原生界面。最终照片/GIF/MP4原图色彩、原生背景持久化与交互观感由用户验收。本轮未生成安装包。

## 三十八、P4.5 歌单/队列抽屉定位严重回归修复（2026-10-11，待人工验收）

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

## 四十一、全部功能归档与 P4.5 完成发布（2026-10-11）

- 用户已明确确认“P4.5 全部验收通过”，要求记录所有已完成功能并Git保存、release打包。**P4.5已完成，已人工验收通过**；第三十三至四十节等待验收/未打包等为历史状态。不得擅自开始新阶段或扩展现有高完成度功能。
- 全部当前能力见第零节、PROJECT_SUMMARY.md 1.1；P0–P4的技术契约及证据继续保留。PROJECT_SUMMARY.md加入仓库，父目录与仓库两份SUMMARY/AGENTS保持同步；docs/P4_PLAN.md与README同步最终状态。
- 最后只改两个文字细节：personalization.css歌名使用裁切后字形drop-shadow，保留长名ellipsis；亮色队列空提示与标题同色且无歌词阴影。检查点/隔离截图在.codex-checkpoints/p4-5-two-text-details-20261011/。
- 玻璃仅限双轨侧栏和全局/播放器胶囊；保持3px blur、SVG/RGB/边缘，亮色7%染色叠加10%白色，全屏18%深底。只增强前景，不恢复82%实底/全局蒙层/歌词矩形/DEV按钮。背景fixed/absolute底层不占位，歌词透明，原歌曲信息位置及防压缩保持。
- 抽屉维持body Portal的fixed播放器顶层内absolute右侧定位/z-index9；App.css两处直属子元素定位白名单必须保留，不可重新用.mp-mask>*统一relative。唯一Audio、媒体代际、暂停意图、拖动不自动seek、事务提交后UI与受控asset契约保持。
- 发布前新验证：前端29文件297项、Rust140项、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过；前端测试用maxWorkers=2避免高并发资源超时，不放宽断言。MSVC linker_messages为既有提示。最终文字修复后background-brand浏览器矩阵通过；用户人工验收单独记录，不将其扩展为所有账号/设备的端到端证据。
- 验收与完整功能文档已保存为8735974；随后npm run release退出码0，hook强制构建当前前端。NSIS：src-tauri/target/release/bundle/nsis/workbench-tauri_0.1.0_x64-setup.exe，35,934,251字节/34.27 MiB，2026-10-11 03:44:28 +08:00；SHA-256为4EAF2FDD4FF6F39850261FB7C21747BA91B8DC0AA87C66331EF7DAFAACE6BB98。详细发布清单见PROJECT_SUMMARY.md7.32。保持版本0.1.0、lockfiles、权限、个人数据和开发窗口；未自动安装/验证升级安装，构建有既有MSVC及STATIC_VCRUNTIME弃用提示。


## 四十二、动态照片背景、独立声音与自动应用图标（2026-10-11）

- 用户补充实际不动的是JPG动态照片，并要求可独立关闭背景声音而保持画面运动；本轮同时接续新增应用自动识别官方图标。检查点为b0708ba，根文档和工作区补丁在`.codex-checkpoints/motion-photo-icons-sound-20261011/`。此前P4.5已完成/已验收结论保持，本轮是用户授权的后续增强，尚待本轮原生人工验收。
- 直接原因是背景按扩展名将动态照片作为普通JPG。新增motion_photo.rs解析JPEG APP1/XMP的MotionPhoto目录或旧MicroVideo偏移，校验内嵌MP4范围/ftyp/tkhd尺寸，提取到应用缓存并以原受控单文件asset/Range播放。保留原JPG及配置路径，不上传/转码/改写原文件；旧静态JPG配置若文件未变，读取时自动识别返回动态资源。缓存只清理本模块生成且不被任何背景授权持有的MP4，清理错误保留低噪声诊断，不把已保存设置误报失败。
- 主界面与播放器各有“背景声音”开关，默认关闭，使用wb_background_sound_v1独立保存。声音切换仅改video.muted，不重设src/seek、不pause/load，不影响现有音乐Audio/队列/进度。若浏览器拒绝有声自动播放，回退静音继续画面并提示。隐藏/失焦/减少动态偏好仍暂停动态背景；此处是声音与动画解耦，不撤销用户的减少动态偏好。原背景不占位/无全局遮罩/歌词透明/玻璃材质保持。
- 新增application_icon IPC：网址只请求目标origin的首页、官网声明的icon/apple-touch-icon和favicon回退；HTML5 tokenizer支持非XML HTML/实体/base并忽略script伪标签，不发送启动网址查询参数、账号或cookie。逐跳校验公网HTTP(S)/DNS并固定解析结果，单响应2MiB、整体6秒、最多4任务；PNG/JPEG/WebP/ICO统一解码为96×96 PNG。EXE/本地LNK经Windows Shell提取图标，初始化/释放COM与GDI句柄，不启动程序，不根据任意名称搜索猜品牌。
- AppIconPicker按目标500ms去抖获取，上传优先；自动图标与目标绑定，旧请求/卸载结果忽略。autoIconData/autoIconTarget随wb_apps保存，离线继续使用缓存，获取失败回退原品牌/分类并允许上传。添加/编辑等待当前图标处理完成，保存失败仍保留表单。应用管理弹窗改body Portal，修复有全局播放胶囊时“添加应用”按钮被遮挡的真实浏览器回归。
- 不增加SQL迁移或放宽asset scope/CSP；npm lockfile保留，Cargo lockfile保留并记录新增直接引用的已有XML/HTML/base64依赖和图标WebP解码依赖。HEVC是否可播放仍依赖系统解码能力；本机已安装HEVC扩展，实测用户原图内嵌1280×720、3.908667秒、6712106字节HEVC视频可解码、画面像素变化。
- 自动验证：前端30文件302项，Rust145项常规回归通过；另两个明确忽略于常规离线门禁的专项已手动运行：用户原始动态照片解析通过，Python官网真实图标获取通过。百度官网首次现场请求未获取到图标，不宣称所有网站保证成功；按原回退路径处理。background-brand-browser-smoke保持48组亮暗/宽度/普通全屏/抽屉矩阵，新增真实照片画面变化、开声再静音后同video/src且loadstart=0、音乐Audio/12秒seek保持，以及自动图标添加/保存/重载。代表截图已查看。npm run build、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked全部通过；MSVC既有linker_messages保留。layout-browser-smoke全量400–1920px、亮暗/玻璃/歌词/封面/抽屉/同Audio检查通过。
- npm run tauri dev已隐藏启动辅助进程并保留可见原生窗口（Responding=true），复用p4-4-step1的WebView profile。临时CDP19227仅绑定127.0.0.1/本次环境，不写项目配置。原生只读调用确认主界面与播放器的已有JPG配置均返回video/motion_photo且授权成功；独立静音视频探针验证真实WebView2播放原图HEVC，0.86秒48帧，并保持音乐Audio/src/queue/暂停状态。真实application_icon IPC从Python官网取图并解码96×96成功。未自动切页/切歌/改队列/选背景/改账号或偏好；原生开关手感与实际听感由用户验收。隔离Vite1421测试服务已结束，1420开发窗口保留。
- 本轮未生成新安装包，7.32的34.27MiB正式安装包仍对应旧验收版本。真实原生听感、选择器体验与新功能最终人工验收由用户完成。

## 四十三、WorkBuddy自动图标与添加窗口回归（2026-10-11）

- 用户明确要求修复WorkBuddy网站/本地EXE图标识别失败及添加窗口移出关闭。前轮动态照片/声音增强保留；修改前HEAD、未提交补丁、未跟踪源码及根文档保存在`.codex-checkpoints/workbuddy-icons-dialog-20261011/`，详细证据见PROJECT_SUMMARY.md7.34。
- WorkBuddy官网声明SVG且favicon.ico为404；app_icons.rs新增resvg矢量渲染为96×96 PNG，禁用image href外部/嵌入资源解析和系统字体，拒绝空图/超限/错误HTML，不执行SVG脚本、不存活动SVG。公网逐跳DNS/超时/原始查询参数不发送规则保持；Cargo.lock记录新增依赖，保留两个lockfiles。
- 用户EXE实测原Shell返回图标在DrawIconEx时报0x8007057A；优先ExtractIconExW读取程序自身资源，Shell作回退并验证HICON，正确释放COM/GDI/图标且不启动程序。前后端统一处理成对外层引号，自动图标缓存匹配、添加/编辑验证与保存使用规范目标，不删除内部空格。
- 自动识别失败后可点击“重新识别图标”；缓存/上传优先和旧请求隔离保持。应用管理body Portal保留，移除mask点击关闭，仅“完成”关闭；移出/失焦/外侧点击/拖选释放均保留草稿。没有将不存在的mouseleave处理误报为根因，窗口行为由DOM及真实鼠标回归核验。
- 前端30文件304项、Rust147项常规回归（3个按需专项默认忽略）、构建与严格offline/locked Clippy通过，既有MSVC linker_messages保留。WorkBuddy真实官网和本地EXE专项均显式通过；浏览器48组矩阵及窗口保留/路径引号/失败重试/添加重载通过，真实动态照片继续运动、声音开关不load且不影响单Audio/seek。
- npm run tauri dev原生窗口已保留且Responding=true；真实IPC分别验证官网/裸EXE/带引号EXE图标96×96且两种EXE路径PNG一致，图标已目视核对。只读原生探针不改用户列表/账号/背景/播放，实际交互手感由用户复验。隔离1421服务已结束；本轮未提交或新打包，旧7.32安装包不含本轮源码修复。父目录与仓库文档同步。

## 四十四、QQ音乐后端第一阶段（2026-10-11，待人工验收）

- 用户明确要求先保存检查点，仅实施QQ后端搜索/歌词/Cookie验证/Vkey/Sign/失败分类，遇到复杂签名或空搜索优先降级，不继续追查VIP直链。检查点为`.codex-checkpoints/qqmusic-phase1-20261011/`，修改前HEAD为2abe7facc3ab0e4015e65fa656f9577b49ff3fa5，完整Git bundle已校验。
- 新增music/qqmusic.rs及credentials/request/response/diagnostics/tests子模块，music.rs仅增量路由；沿用原IPC、共享HTTP Client及window/requestId取消，不新增客户端、IPC权限或后台脱离任务。单请求2秒/整操作5秒/响应2MiB，有限一次历史zzb签名兼容尝试，不声称支持当前复杂签名或VIP。
- QQ Cookie独立字段，候选格式/身份验证成功后才原Mutex读改写及原子保存，失败保留原文件，清除不联网；昵称不能证明登录。保留网易云和酷狗原行为。日志仅状态码/数量/长度/耗时/分类，不含关键词、凭证、签名、直链或歌词全文。
- 搜索空结果返回明确“暂无匹配或接口/签名受限”；歌词支持明文/Base64 UTF-8/实体和0秒，损坏不伪装无歌词；Vkey空地址/受限保留分类并提示“该歌曲暂无版权/需VIP，或解析失败”。不伪造地址或跨源替换。
- 保留304前端/147 Rust并新增23项Rust，当前304/170常规回归通过，另4个专项默认忽略。npm build、cargo offline/locked test、严格Clippy/build通过，既有MSVC linker_messages保留。QQ匿名官方网络专项显式通过：双模式搜索为空、歌词成功、Vkey104009、匿名账号1000均有正确结果/降级；首次冷连接超时原日志保留，未放宽2秒预算。
- npm run tauri dev已启动并保留，Responding=true。原生真实IPC验证输入拒绝、早取消、无效Cookie不保存、搜索降级、歌词2548字节/68行及Vkey空地址unavailable；同Audio/src/队列/暂停状态保持。临时CDP19227仅绑定127.0.0.1/进程环境，复用原P4.4 profile，不改账号/曲库/应用/背景。
- 尚未实施V13、前端适配器/QQ标签/第四队列/侧栏/UI。真实QQ凭证与VIP播放、人工验收未确认；等待本阶段验收后才进入下一阶段。本轮未提交或打包。详细说明在docs/QQMUSIC_PHASE1.md与PROJECT_SUMMARY.md7.35，两份AGENTS/SUMMARY同步。
## 四十五、QQ音乐第二阶段：V13与四源接入（2026-10-11，待人工验收）

- 用户明确授权第二阶段，历史第一阶段等待描述不再限制本阶段实施。修改前HEAD为dba0c160ec18017592733908fef4db583f47c97b；完整Git bundle/HEAD/补丁/根文档及SQLite backup一致性备份保存于`.codex-checkpoints/qqmusic-phase2-20261011/`并验证完整性。
- 仅追加V13重建playlist_tracks、music_lyric_cache、music_lyric_overrides的source/target_source/matched_source约束以允许qqmusic；V1–V12原SQL逐字核对不变。逐列复制、计数/FK保护、DROP/RENAME/三个索引恢复由原SQLx迁移单事务承载；失败回滚数据/结构/版本。旧UUID、快照、顺序、时间、绑定及CASCADE/SET NULL保持，手动搜索绑定仍限网易云。
- MusicService默认新增QQ adapter，复用原IPC/RequestScope/独立子RequestId、后端共享Client/窗口取消；source身份隔离缓存/四队列/索引/HMR，QQ失败不进入酷狗跨源回退。空/空白/null地址明确unavailable且不缓存；QQ歌词启用。HMR旧三源快照与旧React搜索状态兼容补空QQ，单Audio/暂停意图保持，不自动播放。
- 顶部网易云/酷狗/QQ音乐/本地曲库，各自保留输入/结果/错误，切换取消旧UI请求；歌曲/队列/歌单提示正确标QQ。歌单和歌词Rust校验允许QQ，QQ封面仅增确切y.gtimg.cn域名。M3U尚无QQ链接适配，明确unsupported避免panic，原文件保持。侧栏已有QQ音乐官方本地图标，复用验证不重复添加/重置导航或个人应用。
- 原304/170用例保留，新增8/5，当前31文件312前端/175 Rust通过（另4个既有专项默认忽略），npm build、Cargo offline/locked test/严格Clippy/build通过，lockfiles不变。QQ浏览器专项验证四源/搜索/降级/官方图标/400–1600px亮暗，真实HTMLAudio生成WAV验证播放/暂停/seek/非当前队列/HMR单owner；不冒充QQ真实音频直链成功。
- 原npm run tauri dev随改动重编译并保留，Responding=true、WebView可见。真实DB V13 success=1，所有业务表与迁移前备份内容一致，integrity/FK通过。只读原生MusicService验证搜索upstream_rejected降级及歌词available，Audio/src/四队列/暂停状态不变。既有ResizeObserver开发提示保留，隔离QQ浏览器无pageerror。
- 详细验证/回退/人工验收路径见docs/QQMUSIC_PHASE2.md和PROJECT_SUMMARY.md7.36。QQ账号输入UI、侧栏源选择、QQ M3U链接属于后续范围；不继续复杂签名/VIP攻关，不宣称真实账号播放或人工验收完成。未提交或重打安装包，停在本阶段供用户验收；父目录/仓库两份AGENTS与SUMMARY同步。

## 四十六、官方通道修复与媒体会话代理（2026-10-12，待人工验收）

- 用户明确授权本阶段并要求续完。检查点`.codex-checkpoints/official-media-phase1-20261011/`含已校验完整bundle、HEAD d8e7d350fee445f8ea8082cfe3001d702c56241d、根文档和SQLite一致性备份，不含账号凭证。V1–V13不变；详细交接见PROJECT_SUMMARY.md7.37及docs/OFFICIAL_MEDIA_PHASE1.md。
- QQ标准搜索参数按官网更新，复杂ag-1/sign仍未实现。主接口空/拒绝/超时可降级官方smartbox真实候选，UI标明候选数量/时长/VIP信息不完整。现场QQ4首及1057字符歌词；一次冷连接超时正确提示。日志不得输出Cookie、uin、sign、关键词、直链或歌词正文。
- music/media_session.rs只监听127.0.0.1随机端口，复用共享HTTP Client；前端只收UUID代理URL，CDN/重定向/凭证域在Rust受控。GET/HEAD/单段Range/206/416、分块背压、seek、流取消、窗口所有权/销毁、早取消墓碑和有界过期清理均实现。切歌suspend等待确认再复用60秒缓存；暂停恢复不改src/seek；dispose撤销。禁止新增客户端或把真实媒体URL/Cookie交给前端Audio。
- 三平台账号输入独立密码框，候选远端身份验证后才原子保存，失败保留。酷狗支持完整userid/token或KuGoo格式及官方autologin，但无真实有效账号成功验证证据；不可核验身份必须拒绝保存。无Cookie不设播放门槛，网易云标准API和外链、QQ匿名Vkey、酷狗匿名解析保留。酷狗搜索正文预算5秒，播放仍单接口2秒/总5秒，新增歌词读取，现场30首/1240字符歌词。
- 稳定错误码兼容旧kind，空URL不猜VIP/版权；账号提交按源失效，pending按存储source清理，保留本地解析/歌词和单Audio/HMR/暂停意图。原酷狗到网易云回退保留，未引入LX。
- 保留312/175并新增7/13，319前端/188 Rust常规测试（另6个按需专项）及构建/严格Clippy通过；生成10秒WAV经真实Rust代理与独立Edge播放、暂停、seek7秒、继续播放专项通过。四源浏览器亮暗/400–1600/HMR和真实原生只读搜索/歌词检查通过，同Audio/src/队列/暂停状态保持。
- 抽测的三平台真实直链仍不可用并明确分类，不能宣称VIP/匿名免费歌曲已端到端验收。npm run tauri dev保留且响应正常，CDP仅本机临时参数；不修改用户账号/曲库/队列/背景，不自动提交或重打安装包。等待用户人工验收确认后才进入LX引擎阶段，两份AGENTS/SUMMARY同步。

## 四十七、账号先保存与独立验证（2026-10-12，待人工验收）

- 用户明确覆盖此前严格准入契约：任何非空Cookie先存本地SQLite为unverified，格式/重复字段/风控/网络失败不得阻断保存。保存成功保留面板及输入，失败验证只提示“账号已保存，但暂无法在线验证（可能受网络或风控影响）”；真实数据库错误仍失败，不伪报保存成功。
- 修改前ae42a8b620ebe36490cf3aaaf05c5a3766b214b8完整bundle/根文档/SQLite一致性备份在`.codex-checkpoints/account-save-unverified-20261012/`。仅追加V14 music_accounts，V1–V13 SQL不变，复用SQL插件池并预加载原DB。旧music.cookie首次按平台导入为未验证并保留，SQLite已有行优先，清除写空行防复活；新的生产保存不再写旧文件。
- 新music_account_status返回四态/配置/版本/验证时间/失败码，不返回Cookie；music_verify_account独立重验。后台有限时任务复用HTTP，按平台管理/取消；保存、清除、重验更新UUID，结果CAS隔离。verifying由运行任务派生，重启不会一直加载。旧严格保存/文件工具测试仅作历史验证器覆盖，不得重新调用其阻断流程作为生产保存。
- useMusicAccounts/MusicAccounts显示灰色未配置、加载验证中并禁用按钮、绿色已验证账号有效、黄色已保存/未验证；自动刷新和重验，面板外不持续轮询，卸载/迟到结果有清理。酷狗同名字段保留最后有效值，空或无效重复项不覆盖有效值。凭证变更按源失效URL，单Audio/已有缓冲/本地歌词及解析不变。
- 旧319/188回归保留，按用户新语义更新相关断言并新增6/6，当前325前端/194 Rust常规测试（另6个按需专项）及构建/严格Clippy通过。真实SQLite异常输入/成功失败/版本隔离/清除/迁移重开与UI四态/Toast/输入保留均覆盖；Edge隔离三平台流程和亮暗截图通过且已查看。
- npm run tauri dev重新启动并保留可见/响应正常窗口；原生只读IPC状态可读，V14迁移成功，DB integrity/FK及原业务表与检查点一致。未自动修改真实凭证或触发真实账号验证，等待用户输入三平台Cookie人工验收。未进入LX、未提交/打包；详见PROJECT_SUMMARY.md7.38及docs/MUSIC_ACCOUNT_SAVE.md，父目录/仓库文档同步。

## 四十八、LX第二阶段第一小步：引擎准入（2026-10-12，待人工验收）

- 用户明确要求直接推进插件执行系统；顺序为新检查点→引擎准入/真实子进程终止测试→用户验收→Supervisor/Job Object/私有通信与取消→V15。截图旧312/175及插件V14编号被当前325/194及V15替代；不重做官方通道/账号旧流程。
- 检查点`.codex-checkpoints/lx-engine-admission-20261012/`包含HEAD 0074fe75b5d604c46214e19cb7740cab2ab4ea51、已校验完整Git bundle、工作区状态/补丁及父目录文档。原工作区干净。本小步无数据库迁移，V15开始前另作SQLite一致性备份。
- 锁定rquickjs 0.14.0，仅std特性、默认C分配器，禁用rust-alloc/allocator/loader/dyn-load/parallel。main.rs在Tauri启动前识别内部Worker模式，engine.rs仅编入二进制，正常主进程不创建JS Runtime。未新增公开插件IPC或可启用的第三方插件入口。
- 准入Worker一次请求后退出，长度帧输入上限2MiB、返回字符串64KiB、JS堆64MiB/栈512KiB、单次25–1000ms；同步执行和每个Promise微任务均受绝对期限约束。未暴露文件/Shell/网络/Tauri/账号；异常仅返回固定码，不转换或输出插件异常对象。
- 新增14项真实进程测试；强杀后wait回收、父进程继续启动健康Worker；原生abort/hang只在测试二进制的专用子进程fixture中注入。该fixture标ignored由驱动显式启动，不是跳过故障验收。生产Supervisor、Job限额、进程树控制和正式取消尚未实施，不能宣称完整安全沙箱已完成。
- 已通过325前端、原194 Rust+新增14进程测试、前端/Debug/Release构建及严格Clippy；同一14项矩阵针对实际Release exe也通过。原生dev窗口已保留，运行故障测试期间13次只读探针最大响应19ms，同Audio/src/队列/暂停状态保持；初始为空闲，不冒充原生实际出声通过。最终证据见docs/LX_PHASE2.md。首次默认并行旧V13/V14测试在删除临时DB时遇Win32 32，原断言不改、串行全量复测通过，原日志保留。既有MSVC linker_messages保留。
- 隔离Edge使用真实PlayerEngine/HTMLAudio和自建WAV，在local/netease播放中触发真实Worker超时/OOM/强杀/原生abort；同Audio/src/queue、进度/UI响应、零额外loadstart及暂停seek保持通过。网易云IPC为测试替身，不冒充真实账号/CDN播放验收。唯一Audio/HMR owner/媒体代际/暂停意图及原四源实现均未修改。
- 当前停在引擎准入验收点；未追加V15、未实现完整LX兼容/四IPC/管理UI/回退策略、未自动提交或生成新安装包。完整已完成功能和P4.5原发布仍保留；两份AGENTS/SUMMARY需同步。


## 四十九、LX第二阶段续接：Supervisor、V15、HTTP Broker（2026-10-13）

- 用户已明确授权立即继续，覆盖第四十八节的引擎准入等待边界；本轮从8da477c和325/208基线开始。新检查点`.codex-checkpoints/lx-supervisor-20261013/`含验证bundle、HEAD/状态、父目录文档及SQLite一致性备份（integrity_check=ok）。本地DB备份含用户数据，禁止上传/输出凭证。
- Windows隐藏/挂起创建Worker，Job配置/分配成功后恢复；限额失败拒绝启动。每个Worker进程/Job192MiB、CPU10%硬限、活动进程1，最多2 Worker且同源1个，过载拒绝无队列。KillOnJobClose及TerminateJobObject处理进程树，主应用不加入插件Job。监管/管道写入使用有界专用线程，取消、Future Drop、窗口销毁、源更新和应用退出均终止并回收，默认5秒总预算。
- 私有匿名管道仅继承显式句柄，v2协议UUID/状态/序号/帧限制，环境仅SystemRoot/WINDIR。v1准入不变；JS堆64MiB/栈512KiB、源码1MiB/帧2MiB/结果64KiB。主进程不初始化QuickJS，无插件错误正文/凭证日志。
- V15新增lx_sources/lx_source_versions，V1–V14 SQL原样保留。同源复合外键、SHA-256和版本策略；hash.js先原子写文件再事务切换引用，失败保持旧版；加载哈希复核并拒绝链接/reparse/超限。旧版本保留；迟到结果按版本拒绝。只有显式诊断执行，导入默认disabled且不执行。
- Broker独立复用HTTP Client，无账号/代理/任意请求头，当前HTTPS443/GET文本。精确域名最多16个、每跳检查；DNS所有地址须公网且直接用于连接，拒绝私网/混合解析/IP字面量/非标准端口/userinfo等。单次执行最多8请求，单请求含体/跳转3秒、3跳、256KiB；关闭自动解压。当前最小lx.request(url) Promise桥，不冒充标准LX回调协议/完整音源兼容。
- 已注册lx_import_source/lx_list_sources/lx_test_source（诊断）并复用cancel_request。完整LX on/send/inited、search/play URL业务IPC及管理UI/聚合回退仍属后续；不修改四源MusicService、player.ts、Audio/HMR/暂停意图。
- 325前端、220 Rust（202库测试+14准入+4监管集成）及构建/严格Clippy通过。另11个ignored中6个旧按需测试、5个原生故障fixture（驱动显式调用）不计为遗失测试。新增12测试覆盖真实Job/崩溃/内存/挂起/子进程禁止、取消/过载、HTTP跳转/流限额及SQL失败回滚/重开/哈希。旧V13临时DB删除再次Win32 32，原断言保持，完整复测通过且首次日志保留。
- Job是资源与故障隔离，未实施AppContainer/受限Token，不宣称原生漏洞逃逸或系统故障绝对隔离。未提交/生成安装包。原生开发验收结果及详细操作见docs/LX_PHASE2.md；父目录/仓库两份交接同步。

本轮原生补记：npm run tauri dev 已保留可见“个人工作台”窗口；真实 IPC 导入/列表/执行/SSRF拦截/取消通过，8次UI探针最大6ms，Audio/src/队列/暂停位置保持。初始播放器空闲，不声称真实播放已验收；临时注册记录已清理。详见本轮 native-smoke.json、database-check.json 和 docs/LX_PHASE2.md。

## 五十、LX 兼容层与业务 IPC（2026-10-13，待人工验收）

- 用户已授权完成本小步，覆盖第四十九节“后续兼容层”的限制。起点323bb00、325前端/220 Rust；修改前完整Git bundle、HEAD/状态/父目录文档与SQLite一致性备份在`.codex-checkpoints/lx-compat-20261013/`。本轮V1–V15 SQL不变，未新增迁移。
- 管理IPC为lx_pick_source_file/lx_import_source/lx_list_sources/lx_set_source_status；原生选择器只返回窗口绑定/单次/120秒token，URL下载与运行域名独立授权，保存默认停用、SHA-256原子文件+事务版本引用。启用先Probe并校验能力，旧诊断lx_test_source不再注册，不能绕过启用状态执行。
- child-only兼容层实现on/request、send/inited、Promise/异步回调/取消、受限timer/buffer/MD5；标准LX仅解析musicUrl，搜索必须显式wb.search.v1。lx_search过滤字段与数量，lx_get_play_url只返回无Cookie的loopback媒体地址；版本/状态代际复核，注册与停用同一门控同步准入，避免已停用快照迟启动。
- Broker扩展GET/POST/HEAD、受限Accept/Content-Type/Referer、API body/响应限额、并发4/总8请求、取消句柄；HTTPS443/精确域名/全部DNS公网/混合回答拒绝/逐跳检查保持，无系统代理/Cookie/Authorization。插件媒体最多8会话/4流，不占官方流配额，Range/HEAD/206/416及停用撤销通过。
- 前端仅在原音乐面板新增“LX 音源”管理/搜索/解析试听。沿用唯一Audio与生命周期，新增临时lx身份/队列/HMR，禁用持久化歌单/歌词写入入口；本轮不做聚合搜索、跨源回退或版本回滚UI，不改三级导航。
- 最终335前端（35文件）、232 Rust常规测试（207库+7兼容+14准入+4监管）、构建和严格Clippy通过。旧11个ignored与新增1个浏览器按需专项不计为遗失测试，原生故障fixture由驱动显式调用；官方/插件两项真实HTMLAudio专项均显式通过。默认高并发前端复测出现12项5000ms超时，原断言/超时不变，按maxWorkers=2完整复测通过，保留负载日志。
- 自建Worker→Broker JSON→媒体代理全链路及Range/撤销通过；真实Edge 10秒WAV播放/暂停/seek7秒/继续播放通过。local/netease隔离页面在Supervisor/Job故障矩阵中保持同Audio/src/队列、零额外loadstart、进度/UI心跳和暂停seek。网易云为音频IPC测试替身，不冒充真实账号/CDN验收。
- 原生真实IPC导入/启用/扩展搜索/解析/SSRF/停用回收死循环/初始化失败保持禁用通过；最初播放器空闲，8次UI探针最大5ms。只清理自建注册记录，数据库插件/版本表恢复0行；20表核验中19表与检查点一致，music_accounts仅revision/checked_at/failure_code不同，Cookie不变，不回滚现有验证状态。
- 修复Worker提前完成时迟到HTTP回复遇关闭输入导致pipe_closed误报的竞态，监管继续读取最终输出；20轮压力回归与全部故障播放专项通过，首次失败日志保留。400/736/1280px亮暗UI检查及代表截图已查看。
- npm run tauri dev保持运行供用户验收。Job不是AppContainer；不承诺任意原生漏洞绝对隔离，脚本未获本地文件/账号/任意网络能力。真实第三方脚本兼容、原生文件选择器交互与最终听感仍需人工验收。未提交/打包，父目录与仓库文档同步；接口/限额/证据详见docs/LX_COMPAT.md。

2026-10-14续接：实现与测试结果沿用本节，补齐7.41/docs交接并重新启动开发版；不重跑旧阶段或变更账号/播放配置。

## 五十一、LX 初始化超时诊断与独立预算（2026-10-14）

- 针对社区 3.js 检查并启用超时，修改前保留 HEAD、完整工作区补丁、未跟踪文件和父目录文档，检查点为 `.codex-checkpoints/lx-init-timeout-20261014/`。本轮不改 SQLite/迁移/账号/用户音源文件；实际 3.js 为 10595 字节，其元数据自校验静态计算匹配，不把超时直接归因于文件大小。
- Probe 独立预算从 5 秒调为 15 秒；搜索/解析仍为 5 秒，Broker 每请求仍最多 3 秒，Job/堆/栈/并发/白名单限制不变。Probe 截止返回 init_timeout；UI 显示“插件初始化超时，可能是脚本过大或包含复杂的同步网络请求”，失败不提交启用状态。
- Worker 以固定枚举、每阶段一次的诊断帧传回主进程，记录 Runtime/兼容层/脚本求值/等待 inited/初始化完成耗时；主进程记录 HTTP 序号、耗时、固定结果码和状态码。脚本求值包括解析及同步执行，不冒充纯解析耗时；不输出脚本、URL、请求头/body/密钥。Worker stderr 仍是协议管道，不允许直接打印日志。
- 修复引擎强制严格模式与普通 LX 脚本赋值语义不兼容；用户脚本自行选择 use strict，兼容层仍严格模式。未改写第三方脚本、自校验或放宽宿主能力。
- 完整前端336项、Rust235项（207库+10兼容+14准入+4监管）、严格Clippy、两端构建通过，既有MSVC linker提示保留。新增真实进程用例覆盖5.5秒初始化成功/解析仍5秒、15秒死循环回收与后续成功、及时取消、严格模式及元数据；新增UI超时提示与禁用保留测试。日志在本轮检查点目录。
- 开发版按用户要求重启供复测；未代替用户声称社区3.js已兼容或在线播放已通过，实际停留阶段以新的tauri-dev.err.log为准。未提交/打包。

## 五十二、LX JS 错误详情与极简 MP3 测试（2026-10-14）

- 用户要求为 resolve 的 script_error 增加 JS name/message/stack，并提供公开 MP3 测试音源。修改前检查点为 `.codex-checkpoints/lx-js-errors-20261014/`，包含 HEAD、工作区补丁、未跟踪文件和父目录文档；无数据库/迁移修改。
- 兼容层同步异常、异步 Promise 拒绝、JSON body 解析错误都经私有 JsError 帧传回 Supervisor；每执行最多一次，字段限长，固定 lx-source.js 文件名保留行列。开发终端 JSON 转义并对常见凭证/URL/长 token 做启发式脱敏；不保证任意自定义文本完全无敏感信息。发布版不打印详情，业务 IPC 仍保留 init_error/script_error 等固定码。修正 token: 脱敏误遮蔽 JSON unexpected token 的问题。
- `examples/lx/test.js` 忽略歌曲参数固定返回 SoundHelix-Song-1.mp3，白名单只需 www.soundhelix.com；同目录 README 给出本地导入/启用/默认 JSON 试听/seek 步骤。不预装、不自动启用用户源、不改播放状态；真实听感由用户复测。
- 公开地址在本轮 HEAD 返回 200 audio/mpeg；字节0–127请求返回206、Content-Range正确。这是直接上游可达性测试，不冒充实际应用已出声。真实Worker测试已验证该文件的Probe和不同musicInfo解析均返回相同地址，媒体仍经原Broker白名单/DNS及loopback代理。
- 前端339项全部用例验证通过（首次338通过/原releaseGate临时目录EPERM失败；保持断言单独复测2项通过），前端构建通过。Rust238项完整回归（208库+12兼容+14准入+4监管）通过；最终脱敏调整单测通过，严格Clippy通过。新增覆盖同步TypeError/JSON SyntaxError/异步RangeError、异常getter失败、日志一次/限长/脱敏/控制符、极简音源忽略参数；真实日志证据见rust-tests.log。既有MSVC提示保留。
- Probe15秒/搜索解析5秒、HTTP3秒、Job/堆/栈/请求限额保持。开发版按用户要求重启供抓日志；最新日志目录同本轮检查点。未提交/打包。

## 五十三、LX 播放域名与 Audio/SMTC 诊断修复（2026-10-14）

- 已确认test音源保存的V15白名单为[]，用户截图上方域名输入仅用于新导入，Worker成功后在媒体代理创建前domain_forbidden，Audio未收到URL；不是CORS问题。
- 列表返回真实allowed_domains，UI分开新导入与已有源的域名编辑。新增lx_set_source_domains：哈希复核、新版本事务/CAS、保留历史策略、停用并撤销旧Worker/媒体会话、重新检查启用。新增回归覆盖已保存域名显示、旧版本失败回滚及维持其它域名拒绝。
- 开发终端增加[lx-media]校验/代理就绪日志，前端[audio]记录src赋值、durationchange、MediaError code/reason/message及网络/就绪状态；脱敏URL，保持原6监听器及唯一Audio。domain_forbidden给出明确的保存域名操作指引。
- SMTC支持qqmusic/lx，LX封面不走系统网络取图；空id/title清空元数据，空artist/album规范为空字符串，同步失败不再Toast或无限重试，不阻塞Audio。
- 修改前检查点`.codex-checkpoints/lx-playback-20261014/`含代码补丁/未跟踪文件/父目录文档及SQLite一致性备份，integrity=ok。无迁移变更。343前端/239 Rust、严格Clippy、两端构建通过；旧V13临时DB清理首次Win32 32，原断言未改且完整复测通过。
- 原生复现test的空白名单拒绝，再按用户截图授权保存www.soundhelix.com并启用，保留原脚本哈希和历史版本。真实Worker→loopback代理Range206→原Audio解码成功：时长372.715秒、进度1.483秒、seek12后到13.136秒、同一个Audio。测试临时静音，结束暂停并恢复原muted；未宣称扬声器听感通过。
- npm run tauri dev最终窗口已保留；native-playback.json/tauri-final.err.log为证据。未提交/打包；本地和其它官方音源逻辑保持，父目录/仓库交接同步。

## 五十四、3.js resolve 异常定位与基础 Polyfill（2026-10-14）

- 用户明确授权本轮直接修改并重启开发版。修改前 HEAD 为2472886，工作区干净；父目录检查点 `.codex-checkpoints/lx-resolve-20261014/` 含 before.bundle、HEAD/状态和两份父目录交接文档。没有数据库/迁移/凭证/用户脚本修改，没有修改 Audio 或官方音乐源。
- 原版真实 Worker 对已导入3.js（10595字节）复现 TypeError: not a function，位置 lx-source.js:266:17，实际缺少 console.group。脚本在线musicUrl调用远端服务，未调用本地AES/Buffer/TextEncoder。修复group/groupCollapsed/groupEnd等常见console方法为无输出操作。
- 新增child-only polyfills.js：有界Buffer基础子集、UTF-8 TextEncoder/encodeInto/TextDecoder（fatal/BOM）、SHA-256/384/512摘要；保留MD5和原LX字节助手。单次字节上限256KiB及原Worker资源/时限保持，无新增依赖。AES/RSA、随机数及其它WebCrypto方法明确抛UnsupportedAPIError+具体API名称，不伪造加密结果；完整Buffer/流式TextDecoder未实现。
- 开发js_error包含operation、location、name、message、stack；命名兼容层文件便于区分，异步HTTP错误保留源脚本请求调用栈。拒绝请求头只打印名称不打印值，限长/脱敏/固定业务IPC码和发布版不打印详情保持。
- 原3.js修复后越过console.group并发起HTTP，当前明确阻塞为UnsupportedAPIError: Unsupported API: lx.request headers User-Agent, X-Request-Key (header_forbidden)。源脚本调用栈42:18→104:24→276:56；Broker原请求头/域名/DNS/重定向策略未放宽。这不代表解析或第三方在线播放已成功，下一适配点是这两个请求头及跨域转发策略。
- 346项前端和构建通过，最终诊断6项复测通过；LX集成34项（16兼容+14准入+4监管）串行全通过，新增本地原脚本opt-in诊断也显式通过，256KiB边界最终复测通过。Rust库全量209通过/1失败：既有V14测试在所有迁移/重开持久化断言完成后，tests.rs:138删除临时DB遇Win32 32，单独复测仍失败；未改断言或账号模块，不宣称全部Rust通过。此前高并发LX测试超时、原Job故障用例超时均保留日志，串行LX/Job专项已通过。严格Clippy、fmt检查、Rust构建通过，MSVC既有链接提示保留。
- npm run tauri dev已重新启动供用户复测；最终进程/窗口状态见本轮日志与dev-status.json。未提交/打包。根目录与仓库AGENTS/PROJECT_SUMMARY同步，详见docs/LX_COMPAT.md；原第三方脚本未复制进仓库。

## 五十五、LX 自定义请求头白名单与 V14 测试清理（2026-10-15）

- 用户明确授权允许必要请求头、拒绝凭证/Host头并记录安全日志、修复V14临时数据库清理和重启dev。起点640a59b、工作区干净；父目录检查点`.codex-checkpoints/lx-headers-20261014/`保留before.bundle、HEAD/状态及父目录文档。本轮跨日续接完成，没有修改用户数据库、账号、源脚本、域名策略或迁移SQL。
- Broker精确允许Accept/Content-Type/Referer/User-Agent/X-Request-Key，大小写不敏感；Cookie/Authorization/Host/Proxy-Authorization/Set-Cookie独立优先拒绝，其它未列入白名单的头也拒绝。保持8字段/每值2048字节，拒绝控制符注入和大小写重复字段；Host由HTTP客户端生成，插件无权覆盖。
- 每跳仍检查已授权域名及原HTTPS443/DNS公网策略。X-Request-Key同源跳转保留；跨源跳转永久移除X-Request-Key和Referer，即使跳回原域名也不恢复。跨域POST body旧拒绝保持。新增header_rejected/header_dropped固定字段日志，只显示已知头名/原因，不输出值、任意头名、URL或Key。
- 含禁止头的请求在联网前整体失败并返回header_forbidden，不静默删头后假装成功；其它合法并发请求继续，Worker可捕获该回调错误。compat.js同步允许列表，保留安全错误详情及原脚本调用栈。
- V14失败根因定位为测试归还池连接/SQLite后台关闭与Windows删除文件的竞态。仅将该磁盘测试限定单连接，并显式await PoolConnection.close等待SQLite worker退出，再关闭池、重开验证、关闭并删除；原迁移/持久化断言全部保留，新增文件删除断言。未修改迁移或账号业务，无忽略错误/固定sleep/无限重试。
- 346前端测试与构建通过；Rust212库测试全通过，会话中断后补跑35集成（17兼容+14准入+4监管）全通过，总247项。V14原用例连续5轮通过；最终Broker6项复核及严格Clippy通过。新增真实本地HTTP覆盖允许头送达、禁止头/注入/重复拒绝、非法请求不影响并发合法请求、同源/跨源/跳回/未授权重定向；真实Worker验证拒绝Cookie后合法头请求继续。来源真实音频URL与听感仍交由用户在dev验收。
- 交接继续同步父目录及仓库AGENTS/PROJECT_SUMMARY；接口策略见docs/LX_COMPAT.md，未提交/打包。最终构建和开发窗口状态另记于本节末尾。

最终收尾（2026-10-15）：严格Clippy与Rust构建通过，既有MSVC链接提示保留。npm run tauri dev已启动，个人工作台窗口Responding=True；dev-status.json、tauri-dev.out.log/tauri-dev.err.log为证据。累计346前端/247 Rust通过，真实3.js在线解析结果由用户复测。

## 五十六、3.js 域名诊断、console透传与媒体Referer（2026-10-15）

- 用户要求查看0:00无声的实际日志、打印resolve异常、透传3.js执行节点、为网易云媒体代理补Referer并重启dev。检查点`.codex-checkpoints/lx-console-20261015/`保留本轮前未提交补丁、HEAD/状态、父目录交接和旧终端证据，保留上轮请求头与V14清理修改。
- 旧dev实际多次resolve为script_error，Error/message=domain_forbidden，原脚本调用栈lx-source.js:42:18→104:24→276:56；尚未返回musicUrl，未进入新的代理音频请求。只读V15核对3.js授权为空或仅music.163.com，原API_URL实际为88.lxmusic.xn--fiqs8s。必须在当前源的运行域名明确授权实际服务并保存/重新启用；本轮未自动改域名、数据库或脚本。
- 开发console改为独立协议事件：operation/level/location/message，最多32条、每条512字符，JS/native/宿主均有界校验；保留执行文本与对象自身数字code/statusCode，不展开musicInfo/响应正文/请求头，不调用getter/toJSON。URL和常见凭证标记脱敏，宿主再脱敏和转义终端字符；发布版关闭。业务IPC固定错误码、原js_error的name/message/stack保留。
- Broker拒绝域名日志明确host/allowed_domains。新增仅原生媒体使用的open_media，在每跳通过原域名/HTTPS443/公网DNS校验后，对music.126.net/music.163.com及真正子域发送固定公开Referer=https://music.163.com/；跨到其它域不发送。不会新增目标授权，不读取Cookie/Authorization，不放宽插件自带Referer校验；脚本API请求不自动加此头。新增upstream_start/response/failed，显示host、方法、跳数、Range/Referer开关、HTTP状态或固定失败原因。
- npm test 348项与前端构建通过；cargo test --offline --locked -- --test-threads=1全通过：213库+18兼容+14准入+4监管=249项，13项既有opt-in忽略。新增/扩展真实本地HTTP验证Referer与Range送达、跨网易云CDN重新设置、跳到其它域移除、未授权CDN仍拒绝、脚本API不自动加Referer；1000条console不破坏Worker协议，日志脱敏/状态码/发布静默前端测试通过。严格Clippy与Rust构建通过，既有MSVC链接提示保留。
- 原版3.js的本机opt-in诊断额外通过：空策略、不联网，终端确实出现Handle Action(musicUrl)、source wy、quality 128k、musicInfo [object omitted]、请求开始、被拒绝域名、Error完整脱敏调用栈及最终script_error；real-source-diagnostic.log为证据。这是日志与拒绝路径验证，不是第三方在线解析成功或听感验收。
- npm run tauri dev用最终代码启动供用户复测；最终进程/窗口状态另存dev-status.json，日志tauri-dev.err.log/out.log。没有修改Audio/官方播放/迁移SQL，没有提交或打包。父目录与仓库AGENTS/PROJECT_SUMMARY同步，详见docs/LX_COMPAT.md最新节。

## 五十七、纯官方网易云测试音源与手填MUSIC_U（2026-10-16）

- 用户明确停止第三方3.js适配，要求仅官方接口的测试脚本、可手动填Cookie、按需加密库和测试方法。检查点`.codex-checkpoints/netease-official-20261016/`保存起点e113518的before.bundle和父目录交接；起点工作区干净。没有继续修改或调用第三方服务。
- 新增examples/lx/netease-official-test.js：仅官方music.163.com/api/song/enhance/player/url，POST表单ids/br=128000，wy/128k，probe无网络；校验数字songmid、HTTP/业务码、对应条目id/code、空URL、试听及真正网易云媒体域名，HTTP直链升级HTTPS仍经过Broker/媒体代理。只记录固定步骤、数字码和CDN域名。测试说明NETEASE_OFFICIAL_TEST.md含完整导入/授权/JSON/手填MUSIC_U/错误码/Range与出声验收步骤。
- 普通表单接口不调用AES/RSA/sign/WebCrypto，无需新增polyfills或第三方库；不得将空直链猜成缺加密库。本脚本不是完整weapi/eapi实现。匿名直接请求的HTTP与顶层code均200，所测样例歌曲item404无URL；不是播放成功，也不能断言填Cookie必能解决。
- 用户本次手填Cookie授权覆盖历史全面禁Cookie限制，仅增加精确POST https://music.163.com/api/song/enhance/player/url、无query/userinfo/fragment的单一MUSIC_U例外；需要目标域名已有授权，保持2048字节、头总数/重复头/CRLF与控制字符检查，禁止其它Cookie字段。任意重定向含同源307/308永久移除Cookie，CDN不带Cookie；Authorization/Host/Proxy-Authorization/Set-Cookie仍拒绝。日志仅固定头名与原因，无Cookie值。未读取宿主账号、未新增迁移或cookie jar。
- 仓库模板MUSIC_U保持空。用户应复制到个人目录手动填入值再导入，不在歌曲JSON填凭证。含凭证副本会按正常脚本保存到本机，不提交或分享；本轮未接触真实Cookie。已有3.js/域名/官方音乐源/唯一Audio均不改。
- 351前端测试与构建通过；Rust全量215库+18兼容+14准入+4监管=251通过，13个既有opt-in忽略。新增真实HTTP测试覆盖凭证仅送达精确接口、错误域名/路径/方法/附加Cookie/重复头/头注入拒绝、同源跳转剥离与跨域POST继续拒绝。真实Worker运行新脚本+本地HTTP+loopback Range206联调通过，确认Cookie只到API、CDN无Cookie且带Referer。该夹具不是线上歌曲出声证明。
- 严格Clippy首轮发现新增测试MutexGuard作用域跨await，已用明确词法作用域修复并保留原断言；最终链路专项、严格Clippy、Rust构建通过。既有MSVC链接提示保留。npm run tauri dev已启动，最终原生检查/窗口状态追加在本节末尾，证据位于本轮检查点。没有提交或打包，父目录与仓库交接同步。

最终原生检查（2026-10-16）：真实dev通过IPC临时导入空MUSIC_U模板，probe outcome=ok且无HTTP；wy/128k/songmid186016经真实Worker/Broker请求网易云官方接口，HTTP200、API code200、track code404，最终Error official_no_url_404，位置lx-source.js:38:95，resolve=script_error。尚无musicUrl/代理播放，不宣称账号或出声成功。临时诊断源已停用并按自己的ID事务清理，已有源/播放器不操作；无凭证脚本哈希文件按正常存储保留。native-official-result.json及tauri-dev.err.log记录证据。最终个人工作台窗口PID24124、Responding=True，dev-status.json已保存。

## 五十八、官方测试Cookie过滤与JSON歌曲ID修复（2026-10-16）

- 用户要求修复完整Cookie被official_music_u_only拒绝及official_invalid_songmid，并重启dev。检查点`.codex-checkpoints/netease-input-fix-20261016/`保留已有未提交补丁、交接、测试文件及私人源副本，前一轮工作保留。原本机示例实际填入完整Cookie，旧脚本又前置MUSIC_U=；没有将任何凭证值写入交接或测试。
- Broker返回校验过滤后的header Map供实际请求使用：原始Cookie最多8192字节，仅保留唯一非空MUSIC_U、输出最多2048字节，其它字段丢弃；重复/空值/控制字符/超限仍拒绝。保持精确官方播放POST接口/域名授权/公网DNS/重定向剥离和Authorization/Host等拒绝。header_sanitized只记录固定保留名和丢弃数量，不输出输入字段名或值。
- 测试脚本升1.1.0，支持原始MUSIC_U值、单字段或完整Cookie，发送前提取唯一字段，不再对完整Cookie盲目增加前缀。用户已填配置保存在本轮private目录的个人修正版及原版，仓库模板恢复空占位；新增空占位回归。含配置副本不提交/分享，后续日志及源码检查避免原样打印它。
- UI已有JSON.parse，无需修改表单逻辑；新增DOM回归确认{"songmid":"1430287528"}完整对象传至歌曲musicInfo。脚本增加有界提取，兼容对象、JSON字符串和误粘在songmid内的JSON对象，校验安全整数/数字串、拒绝无效输入。回归确认最终表单ids=[1430287528]，不将对象String化为ID。没有修改IPC字段白名单/单Audio。
- 355前端测试及构建通过；Rust216库+18兼容+14准入+4监管=252通过，既有13个opt-in忽略，严格Clippy与Rust构建通过。真实本地HTTP断言仅MUSIC_U到达服务器，无tracking/csrf，重定向仍移除；>2048的整串Cookie过滤后可发送、重复/空/注入/超限拒绝；真实Worker使用完整Cookie测试值的联调通过。MSVC既有链接提示保留。
- 已只读确认唯一启用的导入源与用户当前旧文件哈希匹配。dev启动后通过正常导入/启用IPC更新同一sourceId的新版本，保留名称、凭证配置和已保存域名，并用用户给出的1430287528做官方请求诊断；实际结果追加于下文。没有修改其它源或账号，没有提交/打包。父目录与仓库交接同步。

最终原生验证（2026-10-16）：已核验旧version并通过正常IPC更新唯一匹配的已导入官方测试音源，同一sourceId保留名称/手填配置/域名，旧版本留存，新版已启用。用户给出的1430287528通过ID校验；脚本先提取MUSIC_U，Broker记录header_sanitized（仅MUSIC_U，未打印值），HTTP请求outcome=ok/status200。官方顶层code200、歌曲条目code404，无URL；最终Error official_no_url_404，源位置lx-source.js:74:95，resolve仍为script_error。两个输入错误已排除，但不能据此认定账号有效或已能出声。未创建音频播放、未操作原Audio。native-result.json/tauri-dev.err.log和dev-status.json为证据，dev已重启并正常响应。

## 五十九、LX 音源删除与受控脚本清理（2026-10-16）

- 用户明确授权增加删除按钮、二次确认、lx_remove_source、V15注册/版本永久删除、受控脚本清理和启用源安全停用，并要求测试与dev验收。修改前检查点`.codex-checkpoints/lx-remove-20261016/`保存HEAD、已有未提交补丁、未跟踪文件和交接，前两轮官方测试改动保留。没有批量删除用户积累的旧源，由用户在界面选择。
- 新增lx_remove_source({id,expectedVersion?})，RegistryLock覆盖版本复核、先停用、运行代际/能力失效、媒体会话撤销、Worker取消并等待回收和后续删除；2秒仍未回收返回source_stop_timeout并保留注册记录。删除不依赖读取脚本，缺失/损坏文件不会阻止删除注册项。V15两表事务删除该源和所有历史版本，V1–V15 SQL不改。
- 哈希脚本只清理app_data/lx-sources内不再被任何源版本引用的文件；共享历史引用保留，原始导入文件不删除。固定UUID/哈希构造路径，拒绝链接/reparse/目录，不递归清理。数据库提交前保存只含哈希的remove-UUID.json清单，事务失败不删文件；提交后清理失败明确返回cleanup_pending并保留重试清单。重新打开管理面板每次重试最多64份已提交删除的清单，注册仍存在的清单绝不自动删除。
- 前端确认显示名称和不可撤销/停止试听提示；提交期间禁用操作且无假取消，成功后移除列表选择/结果及该插件队列。player.removeLxSource仅停止目标插件正在播放/解析的音频，不自动切歌、不重建Audio；其他插件/官方/本地播放保持。文件清理失败有独立重试按钮，提交失败刷新真实停用状态但不假报删除成功，面板卸载后成功提交仍处理播放器清理。
- 新增前端确认/取消/提交/失败/重试/卸载与播放器隔离回归；Rust覆盖全版本/共享历史引用/CAS/回滚/缺失文件/目录拒绝/Windows文件占用/重试恢复和真实Worker隔离回收。原生脚本scripts/lx-remove-native-smoke.mjs只创建删除自身fixture，检查真实IPC、数据库记录、哈希文件、媒体租约、Worker与现有状态保持。最终测试和dev结果追加于下文。

最终验证（2026-10-16）：前端364项全通过，npm run build通过；Rust全量中220库/18兼容/14准入通过，新增监管夹具曾因缺少合法inited及request handler失败，补齐测试夹具后5项监管完整复测通过，合计257项通过、13项既有opt-in忽略。严格Clippy与Rust构建通过，保留原MSVC链接提示。日志位于本轮检查点，初次错误日志保留，不以删除断言规避失败。

npm run tauri dev已启动；scripts/lx-remove-native-smoke.mjs通过真实IPC创建同哈希两个临时源及新增版本，启用后创建媒体租约和死循环resolve，再调用删除。确认Worker取消、旧媒体URL HEAD返回404、SQL两表目标记录均0、独占脚本删除/共享脚本保留/最后引用删除后清理、重复删除安全。原有全部音源列表与单Audio/src/暂停状态/五源队列比较不变；临时fixture全部通过新删除IPC清理。证据native-remove.json、native-remove.log、tauri-dev.err.log及dev-status.json；真实界面交互仍供用户人工验收。未提交或打包，父目录与仓库交接同步。

## 六十、P5.0 本地曲库与网易云官方通道（2026-10-17）

- 最新用户指令为继续完成全部四项任务，覆盖中途“任务二前停止”；本轮实现范围见docs/P5_LOCAL.md。修改前工作区干净，检查点WORKBENCH_ROOT\.codex-checkpoints\p5-local-20261017保存before.bundle；迁移前数据库另保存在private/before-v17.db，私有文件不提交或分享。
- 删除酷狗/QQ音乐/LX前后端解析模块、注册命令、UI、专项测试和rquickjs依赖。只保留local/netease类型、队列和账号配置；独立应用启动器网站快捷方式继续保留。历史V1–V15 SQL逐一比较无变化，追加用户指定V17（此前无V16）。V17删除两张插件注册表；旧来源歌单/歌词在读取时白名单过滤，先过滤再解析快照，不影响本地及网易云记录。
- 新增library_pick_files/library_import_files，多选及常驻主窗口原生拖拽导入，单批最多5000文件，不触发全目录音频扫描。MP3/FLAC/OGG原样播放；加密扩展名在打开前跳过并返回指定友好提示。Lofty提取Ogg标签/内嵌picture，同名LRC自动关联，新封面最大500px JPEG，旧PNG兼容；真实事务/取消/去重/文件授权保持。
- 曲库右键增加仅移除索引；歌单详情增加可搜索/跨搜索勾选/分页的批量添加弹窗。M3U新增文件夹选择入口，无M3U时明确Toast。网易云官方免费请求保留，无直链返回audio_url_present=false并显示普通提示；删除第三方与outer URL解析回退。全局唯一Audio、媒体代际、暂停恢复及账号落盘契约保持。
- 最终前端33文件313项、Rust160项全通过，4项既有opt-in默认忽略；另显式运行真实Edge媒体代理Audio测试1项通过（进度/暂停/7秒seek/恢复）。npm run build、cargo fmt --check、严格cargo clippy --offline --locked --all-targets -- -D warnings及cargo build --offline --locked通过。Clippy首轮发现删除音源后的单元素循环，已修复并通过复查与相关SMTC测试；保留既有MSVC链接器提示。最初前端releaseGate因并发编译超时，最终双worker全量运行通过，未削弱断言。
- npm run tauri dev已启动，最终主窗口PID3676、Responding=True。真实用户库V17 success=1，两张LX表不存在，integrity_check=ok、foreign_key_check=0；启动前已本机备份。scripts/p5-native-smoke.mjs通过真实IPC导入3个合成文件并跳过1个加密扩展名，批量歌单3项；三格式均真实WebView播放、asset Range206、暂停/seek/恢复且同一Audio，最后删除测试自身记录/临时歌单，原音频保留。
- 原生界面自动检查因用户已打开播放器/弹窗而停止，未强制点击、关闭或重置用户界面；无新界面人工验收结论。资源管理器实际拖拽、亮暗主题外观及真实账号歌曲体验待用户验收；拖拽监听和UI流程有DOM回归。dev日志曾出现ResizeObserver loop提示，未在用户操作中继续自动干预，不能宣称日志完全无错误。只读确认当前运行UI仅有网易云/本地曲库/我的歌单/账号四个标签。
- 证据：frontend-tests-final.log、frontend-build-final.log、rust-tests-final.log、clippy-final.log、rust-build-final.log、media-browser-final.log、native-smoke.log、migration-check.json及tauri-dev日志，均位于本轮检查点。没有提交或打包；父目录和仓库AGENTS.md/PROJECT_SUMMARY.md同步。本机用户源脚本原文件保留，插件系统不再加载它们。

## 六十一、本地歌词实时读取与缺失封面恢复（2026-10-17）

- 用户明确授权修复本地歌词/封面并启动dev；修改前HEAD为3ea5cdde50f3fcb059785d44d1c63c175fa5caa2，检查点`.codex-checkpoints/local-lyrics-cover-20261017`保存before.bundle。私人数据库备份仅在该目录private中，不提交或分享。
- Rust每次library_lyric重新扫描音频同级LRC，旧lyric_path不阻止新文件发现；前端MusicService先读本地，再考虑手动绑定/在线缓存。精确/去标点/歌手标题互换/元数据标题/重复标题匹配保留版本文本和歧义拒绝，同歌手不同歌曲不得互配。UTF-8/GBK及UTF-16 BOM支持保留，无外挂/空外挂再读Lofty Lyrics和UnsyncLyrics（MP3 USLT）。无时间戳歌词显示原文，重新加载按钮保留。
- library_resolve_cover新增可选refreshMissing，播放器传true，缺失索引/缓存时补读内嵌图片并存最大500px JPEG；手动封面及普通列表读保持原契约。封面持久化在mutation锁下提交，失败清理自身暂存；单例Audio/取消/迟到过滤/暂停保持。普通/全屏/窄屏唱片尺寸约增加25%。
- 前端315项、Rust163项通过，4项既有opt-in忽略；npm run build、cargo fmt --check、严格Clippy及cargo build全部通过，既有MSVC链接器提示保留。新增MP3/FLAC/OGG真实标签夹具验证USLT/Vorbis、GBK外挂动态修改/移除、旧提示失效、封面补提取/缓存重建/500px限制以及原音频字节不变。独立Edge组件布局在两种主题、普通/全屏、1280x840及960x640共8组检查无越界或歌词重叠；不是原生完整界面人工验收。
- 用户确认实际文件已移到D:\BaiduNetdiskDownload\音乐。正常多文件导入确认三首已存在（duplicate=3），未新增/删除用户记录；《我爱你》沿用新目录已有的“我爱你 - 曾沛慈_kgg-dec.flac”，同曲重复文件跳过。真实IPC读取两版《想见你》和《我爱你》的歌词均available（3205/1335/1994字符），封面均500x500，读取前后原音频SHA-256不变，原Audio/src/暂停保持。八三夭音频与LRC的歌手/标题顺序相反已实际匹配。旧目录失效记录仍保留，不自动重写歌单引用。
- 真实IPC合成夹具验证重复标题+GBK、磁盘改成UTF-8后不重导入即返回新内容；测试自身索引已清理。native-samples.json、native-live.log、visual.log、完整测试/构建日志保存在本轮检查点；不保存用户歌词正文到日志。npm run tauri dev已重启并保持运行，供用户验收；未提交、未打包，父目录交接同步。

## 六十二、本地曲库布局与全局视觉对齐（2026-10-18）

- 用户已确认四项任务，并明确新增文字检查属于第四项视觉对齐；按本地信息/唱片、曲库扩容、流畅度、全局对齐顺序实施。修改前HEAD为a61d1f52ff5803c5a0942cebde255b4bf8a139e5，检查点`.codex-checkpoints/visual-alignment-20261017`保存并校验before.bundle；详细结果见docs/VISUAL_ALIGNMENT.md。
- 本地页使用独立mp-local布局：歌曲信息在右侧歌词上方，唱片用实际容器高度约束。网易云普通页与全屏页保持原位置。目录默认收起为数量，可展开并独立滚动；歌曲区使用剩余高度，固定工具栏/列名/分页，56px行高，当前曲目高亮，换页/搜索回顶。保留导入、编辑、定位和仅移除索引行为。
- 玻璃位移图中心批量填充、边缘计算，保持原DPR与像素结果；关闭即释放SVG滤镜，PNG缓存最多12项/4MiB，卸载清空。MusicPlayer memo及稳定回调避免无关切页重绘；胶囊高度观察合并到下一帧。交替旧/新算法微基准三种尺寸约27–33%局部耗时降低，不宣称整页帧率/鼠标延迟提升相同比例。
- 全局补齐今日卡片间距，统一页头/卡片/正文/说明文字的位置、字号和行高；检查亮暗颜色、日历文字与按钮对比度，自定义背景下本地歌曲信息加字边。保留玻璃透明度、减少透明偏好及财务配色。
- 前端33文件319项通过，后续换页滚动调整43项相关回归再通过；前端构建通过。Rust163项通过、4项既有opt-in忽略，严格offline/locked Clippy与构建通过，保留MSVC链接提示。隔离Edge验证340首/8目录、四种窗口尺寸、双主题、默认/合成背景、折叠/搜索/分页/文字对比度及网易云位置隔离；主页面八个入口均有双主题截图。
- 原生实际背景/曲库下，唱片完整位于舞台，歌曲区约272px；目录折叠前后Audio/src/队列/索引/暂停/位置保持，无捕获的pageerror。该次启动未播放歌曲，不作为真实连续出声验收。npm run tauri dev供用户确认实际鼠标手感和外观；未提交、未打包，未改用户文件/账号/曲库数据。父目录与仓库交接同步。

## 六十三、网易云账号面板与官方 WebView 登录（2026-10-19）

- 用户明确批准组件拆分及实施顺序：检查点→前端→后端→保存成功自动关闭和绿色联动。检查点 `.codex-checkpoints/netease-login-20261018` 的 before.bundle 验证通过，起点 e021214b295a31bd0ca68c8ea41f5e84e012be44。
- MusicAccounts 拆分平台节点、可隐藏 SVG 连线、官方登录操作和手动 Cookie 表单。独立 Portal 面板、焦点循环、Escape/关闭、亮暗/窄屏及减少动态/透明适配；占位平台点击只提示暂不支持，不恢复任何已删除音源。
- 新增 open_netease_login_webview、netease_login_status、cancel_netease_login，仅 main 可调用。800×600 WebviewWindowBuilder 加载指定官方登录地址，隐私会话隔离，官方 HTTPS 顶层导航限制，额外弹窗拒绝。远程网页不获主窗口数据库/文件权限。
- spawn_blocking 中调用 cookies_for_url，读取 HttpOnly/Secure 的 MUSIC_U；仅保存必要字段，不将 Cookie 放进事件/日志。读取10秒、总等待5分钟，支持聚焦、关闭、取消、超时、保存失败。会话锁串行化手动提交和扫码提交，旧会话失效；SQLite成功才关闭并通知 saved，在线验证沿用AccountTasks/revision/CAS。
- 前端按sequence去重/隔离迟到事件，成功走统一缓存失效与账号刷新，取消旧搜索/歌单请求。播放器单例/src/队列/播放意图不改动。捕获保存与在线验证状态分别显示，不凭 Cookie 推断VIP。
- 324项前端全量、167项Rust通过（4项既有opt-in忽略），最后账号9项复测通过，两端构建及严格Clippy通过。既有图标测试补等待异步busy=false，原断言/场景保留。详细证据见 docs/NETEASE_LOGIN.md。
- 新增 native smoke example 使用生产login.rs和内存SQLite存储替身，验证实际窗口尺寸/HttpOnly读取/自动关闭/重复聚焦/隐私会话/失败与取消/主窗口边界；不接触用户数据库。独立example补Common Controls v6 manifest修复TaskDialogIndirect入口点问题；测试保留无图标资源和WebView退出注销提示，生产构建保留既有MSVC提示。
- 开发版已启动，检测到用户已打开账号面板后未继续自动操作。真实扫码与在线账号验收留给用户；未提交、未打包。父目录文档同步。
## 六十四、网易云断流恢复与播放诊断（2026-10-19）

- 用户已确认第六十三节真实网页登录正常；本次授权修复断流/seek失败、代理请求头、VIP/版权提示。修改前保存并验证 `.codex-checkpoints/netease-recovery-20261019/before.bundle`，HEAD为7c03dd7cad541568aebb256f89fe36c4410ae516。
- 单例Audio新增error/stalled/waiting恢复，8秒无进度才处理停滞，每次播放最多2次重取；强制清本曲URL缓存、撤销旧媒体会话，metadata后按原/最新seek恢复，并保留暂停意图、歌词、封面与队列。切歌/销毁/取消隔离迟到结果，metadata/play有界等待。
- Rust每跳显式Windows Chrome UA与网易云Referer，保持Range和Cookie/CDN边界。新增安全CDN状态/断流分类及歌曲ID/code/fee/试听标记诊断；空URL不再猜测VIP/版权，明确版权消息才显示暂无版权。
- 前端333/Rust170通过（Rust4项既有忽略）、严格Clippy及两端构建通过。真实隔离Edge在截断HTTP流、持续不供数两种合成音频场景恢复到约69秒，Audio不变；生产dev已启动。最终真实只读探测确认：第1/5首1403215687/2015070228官方API200、有URL、fee=1/payed=1，但新地址CDN403；电视原声带1443886268为206。不能归因API404/无URL、不能凭403判无版权或过期。真实长时间续播仍待人工复测。详见docs/NETEASE_PLAYBACK_RECOVERY.md。
- 最终dev使用检查点内临时配置运行在1422（1420属于另一个项目，不停止其进程），原tauri.conf.json不改；最新日志dev-1422.out.log/dev-1422.err.log。
- 2026-10-19续接复核：当前播放器专项41项及隔离Edge截断流/持续停滞两场景再通过，均同一Audio、一次重取、约69秒续播。1422服务和原生窗口仍正常响应；未新增业务代码、未重跑全量构建、未操作真实播放状态。真实歌曲完整播放/听感仍待人工验收，详见上述诊断文档续接复核节。

## 六十五、网易云CDN 403桌面客户端上下文（2026-10-19）

- 用户要求继续修复，并提供D:\Mineradio作为参考。先保存并校验`.codex-checkpoints/netease-cdn-403-20261019/before.bundle`，另保存之前的未提交补丁及未跟踪文件；上一轮恢复改动保留。
- 对照Mineradio本地源码及同账号实测：原官方API有URL但CDN403；HTTP/HTTPS、Referer/Range、码率、禁缓存、仅改接口域名未解决。原请求仅补`os=pc`即206；两首原ID1403215687/2015070228均可取得MP3，不替换为其它录音。不能由此断言网易云内部签名规则，旧“新地址仍403”结论现有修复覆盖。
- playback_request仅在有账号时覆盖请求中的旧/重复os为唯一os=pc，保留其它Cookie字段，不写回账号、不改变登录与验证、不发送Cookie给CDN。匿名不造凭证；保留原API/域名/128k及单Audio、限次续播；不引入EAPI、第三方源或同曲替换。
- 333前端/171 Rust通过（4项既有忽略），fmt、严格offline/locked Clippy及两端构建通过，保留MSVC链接提示。最终真实IPC代理/播放验证及开发版状态见docs/NETEASE_CDN_CLIENT_CONTEXT.md。本轮未提交、未打包，父目录交接同步。
- 最终真实IPC/Rust代理完整读取两首原ID分别3,837,825/3,863,085字节，中段Range206；隔离Edge暂停seek后66秒续播跨过72秒、末尾5秒正常ended，无Audio错误。主窗口Audio/src/暂停/索引保持，测试会话释放；dev1422保留。初次隔离页来源限制已在测试夹具修复并保留失败日志。

## 六十六、网易云完整搜索与歌手主页（2026-10-20）

- 用户明确授权三项搜索/歌手重构。检查点netease-artist-20261019保存并验证bundle及原未提交成果；先前CDN403修复保留。
- 单曲搜索改用官方cloudsearch/pc取得完整封面/时长；新增歌手搜索、netease_get_artist_detail和netease_get_artist_songs。共用SQLite Cookie、HTTP Client、Requests与前端账号代际；只匹配同名歌手，热门歌曲不受普通搜索30首限制。
- 搜索和主页共享OnlineSongList，展示500px官方封面、歌名、歌手、专辑、时长、VIP与播放/添加队列；空白/Escape收起、搜索框/Enter重开。歌手卡预取热门曲，主页圆形头像/渐变/简介/粉丝数/播放全部/返回搜索，保持单例Audio。
- 前端337项、Rust173项通过（4项既有忽略），严格Clippy和两端构建通过。真实IPC曾沛慈10763返回50首、粉丝数；普通搜索30首中两首上游无专辑名显示未知专辑。隔离Edge双尺寸双主题、实际图片加载及控制栏避让通过；人工原生交互/听感待用户确认。
- 头像原图约18.8MB，使用官方500px图片参数后约298KB；未改本地文件。开发版使用临时1422配置，生产配置未改。细节/证据/限制见docs/NETEASE_ARTISTS.md，未提交或打包；父目录与仓库文档同步。

## 六十七、音乐五模块商业化打磨（2026-10-20）

- 用户确认后按歌词→视觉对齐→本地去重/排序→网易云歌单详情→歌手权重顺序实施，各模块先测试再继续。检查点commercial-polish-20261020/before.bundle已验证。
- 歌词工具移动到本地详情/编辑；前奏首句高亮居中、歌词区扩展；弹窗标签/首行复选框/列表按钮对齐。歌词子弹窗搜索阻止冒泡保存元数据。
- 本地标题拼音/自然升序与倒序；实际标签+时长≤2秒、真实容器/码率优先的事务去重，版本正则防误合并，保留UUID/手动信息/歌单引用/歌词，冲突保守保留。只调整曲库索引，不删除原音频。播放失败会话内标红。
- 网易云抽屉点击只打开详情，完整trackIds补齐后选曲才替换队列；歌手按明确认证/粉丝/专辑排序，支持G.E.M.前缀，默认首卡及折叠其他卡。
- 最终前端344、Rust179通过（4项既有忽略）、严格Clippy及两端构建通过。最终npm测试使用--maxWorkers=1，344项全部通过；先前并发超时及Toast兼容断言失败日志保留，Toast已修复。隔离Edge亮暗双尺寸布局与前奏居中通过。开发版1422已启动并打开音乐页；用户Esc停止原生自动操作，已停止，真实曲库/账号/听感待人工验收。详见docs/COMMERCIAL_MUSIC_POLISH.md、PROJECT_SUMMARY.md7.58。未打包。

- 2026-10-21截图复验：移除唱片外阴影造成的方形边界；歌曲表头对准封面中心，歌手/专辑/操作列居中，播放与添加统一SVG，VIP亮暗金色。双尺寸亮暗隔离截图及中心坐标检查通过，最新构建记录见acceptance-final-build.log。

## 六十八、歌手主页与搜索连续滚动（2026-10-21）

- 根据两段录屏修正内外嵌套滚动：歌手简介/卡片与歌曲共用内容滚动区域，导航/关闭保持可见，歌曲表头吸顶；共享网易云歌单详情同步。长简介改展开/收起，矮窗口摘要精简，保留列居中和金色VIP。
- 全量344项通过，最后布局微调后补跑歌手相关测试和前端构建通过。首轮worker启动超时记录保留；未修改Rust。隔离Edge两尺寸亮暗、滚轮700px、简介移出/表头吸顶/末行可见/无双滚动/列对齐验证通过。开发版热更新，待人工复验；详见docs/COMMERCIAL_MUSIC_POLISH.md与检查点music-scroll-20261021，未打包。


## 六十九、酷狗官方在线接入与未完成边界（2026-10-21）

- 用户确认后实施，检查点kugou-online-20261021保存并验证bundle、原未提交补丁和未跟踪文件。保留上一轮视觉/连续滚动成果。
- 新增官方搜索、同名歌手认证/粉丝排序、最多100首精确歌手ID匹配作品、公开歌单搜索/详情、独立酷狗账号WebView及手动Cookie。复用共享HTTP、取消、账号代际、单例Audio、媒体代理、断流恢复、OnlineSongList和连续滚动。账号先保存unverified，尚无可靠账号验证接口，不推断VIP。
- 真实IPC曾沛慈返回50首、歌手7016及100首匹配作品、30个公开歌单。歌单8221451总57/返回30明确标记不完整并禁止替换队列。原曲gj7i4a5/25a8zxd7官方播放要求安全验证，未取得CDN/实播成功证据。个人歌单同步与完整大歌单尚未实现。
- Rust184通过/4既有忽略、严格Clippy及构建通过。前端最终结果见本轮日志与KUGOU_ONLINE.md。隔离Edge亮暗双尺寸20张截图及中心/滚动/避让检查通过；真实合成WAV在酷狗路径同Audio恢复到约69秒，不能代替酷狗CDN实播验收。
- 开发版1422正常响应，真实扫码/登录后出声/seek/长播及原生视觉待用户验收。未提交、未打包，父目录交接同步。后续不得把本轮标为酷狗全部完成，不引入跨源回退、第三方解析或伪造完整歌单。

- 2026-10-21续接账号状态修复：官网AutoLogin响应须返回同账号/有效期/令牌齐全的KuGoo Set-Cookie才确认verified，不执行脚本或仅凭HTTP200判断；旧UNSUPPORTED_CAPABILITY按revision自动补验一次。真实原生启动后SQLite状态verified、failure_code为空。平台节点/官方区域/手动区域/连线统一更新；独立窗口改直达官方扫码登录页，修复首页800px下登录按钮x=878不可见。
- 最新前端352/Rust185通过（4既有忽略），严格Clippy和两端构建通过，4张已验证状态亮暗双尺寸复查。原曲gj7i4a5登录后正式URL/歌词及CDN Range206通过；个人歌单和完整大歌单仍未完成，长播/seek仍需人工验收。软件已重新启动，详见docs/KUGOU_ONLINE.md。


## 七十、音乐账号品牌图标与搜索标题对齐（2026-10-21）

- 按用户截图移除账号平台卡片端点、操作区装饰点、整条连接线与显示开关；双栏改32px间距，关闭按钮使用18px SVG和34px居中容器。此条覆盖历史保留连线的视觉约定。
- 账号卡片和官方登录按钮使用官网品牌素材：网易云favicon、酷狗高清页头标志区域、QQ音乐官网favicon；素材原文件本地打包，不使用手绘替代。所有已接入在线平台（网易云/酷狗）的搜索/公开歌单标题右侧显示22px平台图标，与标题间隔14px、垂直居中。
- 352项前端回归与构建通过；16张隔离Edge截图覆盖两平台、账号/搜索、1280×840/960×640、亮暗主题，实际查看代表截图并验证所有图标加载、关闭按钮中心、标题图标中心、无节点连线和面板边界。未修改Rust/凭证/播放逻辑；未打包。检查点music-brand-alignment-20261021。


## 七十一、品牌胶囊与右侧歌单平台页签（2026-10-22）

- 续接用户已确认的三项任务；搜索标题右侧改为官方图标与官方名称的一体胶囊。右侧“我的歌单”常驻本地/网易云/酷狗页签，与顶部播放源独立；酷狗页签直接浏览和搜索公开歌单，个人歌单同步仍未实现。
- 保留原歌单详情、取消、单Audio和部分歌单禁播契约；返回详情回到原侧栏平台。352前端测试、构建通过；两平台三场景亮暗双尺寸共24张隔离截图与坐标检查，代表截图已目视检查。
- 检查点online-platforms-20261022保存并验证before.bundle及未提交成果。本节点按用户要求在开始QQ实现前提交。后续QQ已获本次用户授权，须同样进入右侧歌单页签和共享胶囊/账号界面；不恢复LX或第三方解析。

## 七十二、QQ官方接入与右侧四平台歌单（2026-10-23）

- 用户已明确要求右侧歌单抽屉同本地/网易云方式增加酷狗和QQ；开始QQ前已按要求提交0688eb2，恢复材料为父目录.codex-checkpoints/online-platforms-20261022。
- 已接官方QQ搜索（受限时仅官方候选并提示）、精确同名歌手及50首作品、个人歌单、完整详情分页、歌词、正式播放与媒体代理；独立官方QQ/微信登录窗口、先保存后验证、共享品牌胶囊/账号视觉、单Audio/取消/分源队列保持。
- 原生真实验证：QQ账号verified；2个个人歌单及详情0/0、2/2；公开歌单106/106完整；曾沛慈4个搜索候选、50首歌手作品；原曲000rbvem3t8eDE歌词1019字符、正式地址和CDN206。原生243.74秒音频进度推进、暂停保持、暂停seek45秒和恢复通过，无媒体错误，同一个Audio。扬声器听感及长播仍待用户确认。
- 账号响应适配：GetLoginUserInfo当前不含uin，按成功RPC、info.retCode及完整登录资料验证；有身份字段时必须一致。匿名和无效会话真实对照code1000，不以昵称或HTTP200单独判断；旧UNSUPPORTED_CAPABILITY按revision补验一次，重启已变verified。
- 前端354项回归（首次发布门禁临时目录占用，原断言单独重跑通过）、Rust213通过/7忽略、严格Clippy和两端构建通过。保留MSVC linker_messages及chunk体积提示。36张亮暗双尺寸三平台截图和坐标检查通过，代表截图已查看。真实证据仅保存状态/计数/公共歌曲身份/媒体指标。
- 开发版1422保留；未生成新安装包。酷狗右侧页签目前为公开歌单，个人同步/完整大歌单仍有既有缺项；不恢复LX或第三方解析。详见docs/QQMUSIC_ONLINE.md，旧阶段禁止QQ描述已由本轮授权覆盖。

## 七十三、品牌胶囊配色与账号会员列（2026-10-23）

- 按用户两张标注截图实施：网易云红/酷狗蓝/QQ绿品牌胶囊；账号卡片固定图标、平台名、登录状态、会员徽标四列，登录状态移至名称右侧，原最右位置显示普通/VIP/SVIP/待确认。亮暗主题分别调文字对比度，保留整体玻璃风格和间距。
- 会员信息独立于账号验证；网易云读取官方profile.vipType，QQ读取官网SRFVipQuery_V2、以HugeVip区分SVIP，iSuperVip不误标超级会员。8秒预算/10分钟内存缓存、绑定账号revision，清除或验证失效中止旧查询。无数据库迁移、凭证日志或播放权限推断。
- 原生重启真实IPC：三个账号均verified；网易云VIP、QQ VIP；酷狗接口无可靠等级保持待确认，不能说普通或已完成酷狗等级识别。界面模拟截图含普通/SVIP/未知，仅用于状态覆盖。
- 前端原全量354项通过，新增会员状态用例所在文件5项复测通过，合计355项覆盖；构建通过。Rust215通过/7忽略、严格Clippy及构建通过，保留既有MSVC链接/前端chunk提示。36张三平台三场景亮暗双尺寸截图与新两列坐标/垂直中心/边界断言通过，代表截图已查看。
- 检查点music-membership-20261023记录修改前6a2fe77、检查日志、截图和只含枚举的native-results.json。开发版1422已重启；父目录和仓库交接同步。详见docs/MUSIC_MEMBERSHIP_VISUAL.md，未生成安装包。


## 七十四、顶部平台胶囊与酷狗会员补齐（2026-10-23）
- 顶部三个在线平台入口改胶囊圆角，未选中保持原中性色，选中按网易云红/酷狗蓝/QQ绿显示；键盘焦点及aria-pressed同步。VIP/SVIP徽标改柔和金色渐变、深色加粗文字，亮暗最小文字对比度5.14:1/5.31:1。
- 酷狗待确认根因是旧会员分派未实现酷狗查询，并非账号未登录。按官网vip_global.js接入独立只读recharge/roleinfo，双成功码及明确role才映射普通/VIP；音乐包/未知角色保持未知，不猜测SVIP。8秒/64KiB/拒绝跳转/账号revision隔离继续保持。
- 真实匿名和无效凭证对照均errno105/error_code20017；本机保存账号成功且role11。开发版重启真实IPC三账号均verified+vip，酷狗已正确返回VIP；不输出或保存凭证、原始个人响应。
- 前端全量354通过、1项首次超时；原文件6项单独复测全过，合计355项覆盖；Rust216通过/7忽略，严格Clippy及两端构建通过。36张三平台三场景亮暗双尺寸截图及选中色/中性色/圆角/金色/列对齐断言通过，代表截图已查看。保留既有MSVC和chunk提示。
- 检查点music-tabs-vip-20261023、修改前提交33a4292；细节见docs/MUSIC_MEMBERSHIP_VISUAL.md。此节覆盖上一节酷狗等级未知的限制；个人歌单/完整大歌单的既有缺项不变。开发版1422保留，未打包。


## 七十五、个人歌单、歌手资料与 QQ 搜索修复（2026-10-23）

- 按五项截图反馈修复：酷狗右侧改读个人云歌单，官方完整歌手简介接入；两平台允许 G.E.M. 等拉丁艺名前缀，邓紫棋可显示歌手卡片。QQ 搜索使用已保存会话，个人歌单兼容 picUrl 等封面字段。
- 酷狗官方 get_all_list/get_list_all_file 完整分页，校验身份/总数/页码/版本/重复条目，空歌单兼容 info=null；c1.kgimg.com 官方封面升级 HTTPS。云曲目稳定身份支持原曲播放、本地歌单和 M3U 往返。账号代际/取消/单 Audio 保持，不引入第三方播放解析。
- 最终真实 IPC：酷狗个人 8 个歌单 0/46/72/27/47/378/22/16 首全部完整，7 张非空封面实际加载；QQ 2 个歌单完整且2张封面加载。酷狗两关键词各50首、简介347/494字符、各100首匹配作品；QQ三关键词各30首，两位歌手各50首作品。个人歌单原曲 URL/歌词1942字符/CDN206通过，原 Audio/状态/队列保持；不等同听感与长播验收。
- 前端356全量通过，Rust220通过/7忽略，严格Clippy与两端构建通过。最终Cargo构建首次因开发实例占用exe失败，关闭测试实例后重跑通过；既有MSVC链接和前端chunk提示保留。24张亮暗双尺寸截图及4张展开简介滚动检查通过，代表截图已查看。
- 修改前6324ee6和before.bundle在music-catalog-fixes-20261023检查点；详细根因、证据和人工路径见docs/MUSIC_CATALOG_FIXES.md。此节覆盖历史酷狗个人歌单未实现描述；公开大歌单部分返回的既有限制仍保留。开发版1422重新打开，未打包。


## 七十六、本地歌单详情页面与添加入口（2026-10-24）

- 用户明确只改本地歌单：右侧选择歌单或完成M3U导入后进入播放器主区域，以网易云详情为视觉基线。固定返回导航和右上角本地歌单名称，封面/歌单信息/六列表格共用连续滚动，表头吸顶；添加歌曲在播放全部右侧，等高居中、间距12px。
- 新增LocalPlaylistPage和仅本地生效的CSS；LocalPlaylists保留原持久化、失败保留、失效项及分源播放行为。重命名/删除/M3U导入导出保留在更多操作；返回明确回到本地页签。在线页面、共享样式、播放器引擎及Rust未修改。
- 前端358项/39文件全量通过，构建通过（既有chunk提示保留）。新增主区域路由/返回/导入后跳转、单Audio、添加失败保留选择/成功刷新用例。两尺寸两主题16张详情加4张添加/滚动截图和几何断言通过，代表截图已查看。
- 原生窗口已有歌单4行、封面加载、导航名称匹配、按钮中心差<0.001px；添加弹窗100条首屏候选、取消和返回/重进通过，同一Audio/地址/暂停状态/队列保持。没有写入用户歌单，人工视觉验收仍由用户确认。
- 恢复点local-playlist-page-20261023/before.bundle，实施前提交1c72b49。开发版1422保留详情页，未打包；本轮只改前端，没有重复运行Rust检查。详见docs/LOCAL_PLAYLIST_PAGE.md。


## 七十七、歌单左侧抽屉与本地曲库舞台（2026-10-24）

- 本轮按三项截图反馈实施，恢复点为music-drawer-layout-20261024/before.bundle（已验证），修改前c3af1c5。
- MusicDrawer新增左右方向，普通/全屏“我的歌单”从左展开，播放队列仍在右侧，沿用互斥/关闭/Esc/焦点返回。舞台按方向避让；本地舞台最大960px居中、28–64px列间距并随可用宽度收缩；窄窗口保留浮层覆盖方式，曲库表格维持原布局。
- 删除酷狗顶部“搜歌单”入口及专用的不可达结果状态，个人歌单/详情、歌曲/歌手搜索和后端官方服务保持。
- 39文件358前端测试与构建通过，既有chunk提示保留。54张隔离截图覆盖三尺寸/三模式/三抽屉状态/两主题，几何断言/互斥/焦点/单Audio通过；12张真实WebView2自定义背景截图及同Audio/地址/暂停状态/队列保持通过，代表截图已查看。
- 仅前端改动，未重复Rust检查、未打包；没有写入用户曲库或歌单。原主题已恢复，开发版留在本地曲库供人工验收。详情及证据路径见docs/MUSIC_DRAWER_LAYOUT.md。本节覆盖历史“我的歌单在右侧”布局描述。


## 七十八、三平台会话维护与失效提示（2026-10-25）

- 用户扩展账号保持登录范围至酷狗、QQ和网易云。酷狗原AutoLogin丢弃新Cookie已修复，20017/20018明确要求登录；QQ官方窗口保留登录类型和对应OAuth白名单字段，加入QQ/微信官方续期尝试。网易云保留__csrf并接收验证成功响应里的新凭证。
- 原生每分钟检查到期：正常6小时、临时失败30分钟；明确NOT_LOGGED_IN停止自动重试。单平台任务、开始时间限频、revision条件和一次SQL原子写回，手动保存/清除后迟到响应不能覆盖，正常续期不重置媒体或队列。
- 失效显示“需登录/已保存 · 需重新登录”；临时网络失败保留“未验证”，旧saved事件不能掩盖失效。关闭账号面板仍更新状态；非空凭证先保存、验证独立契约保持。
- 363前端/39文件、228 Rust通过/7忽略、严格Clippy及两端构建通过；12张隔离亮暗双尺寸截图/溢出断言与6张原生三平台亮暗截图通过，代表截图已查看。既有MSVC/chunk提示保留。
- 真实三平台verified，网易云2/酷狗8/QQ2个歌单可读；酷狗及QQ微信登录的主凭证在SQLite中实际轮换，同Audio/地址/暂停/队列保持。用户已完成官方微信登录，音乐凭证模式get_access_token=0成功，JSON新凭证严格匹配账号并保留u64精度。QQ号码登录旧凭证续期返回10006，网易云refresh探测code400，两者原会话有效但尚未验证成功续期。多日保持未验收，不保证固定天数。
- 恢复点kugou-session-20261024/before.bundle、修改前753ebbf。详细实现、协议依据、证据与边界见docs/MUSIC_SESSION_MAINTENANCE.md。最新开发版1420已重新打开，重启后界面三平台均已登录/VIP。未打包，不修改平台账号安全设置。

## 七十九、全项目流畅度与动态背景优化（2026-10-25）

- 修改前工作区干净，基线90b5d6a、标签checkpoint/performance-before-20261025及performance-20261025/before.bundle已保存并验证。用户明确批准仅动态背景简化细微RGB色散；静态背景继续使用原效果。
- 八个业务页memo边界、日程/待办索引、资金/今日汇总缓存、搜索前40项截断、曲库搜索与排序缓存、歌词二分和在线歌曲行局部刷新已实现。保持页面布局、业务操作、原排序/搜索语义和单Audio。
- 动态照片/视频/GIF的导航及播放胶囊改一次折射，保留模糊/镜头微纹理/颜色/边框/按钮动画。主界面与播放器独立判断；静态/默认恢复RGB，视频暂停不切换材质，共享位移图缓存，不新增逐帧脚本。
- 372前端测试/40文件与构建通过；8组布局几何与修改前完全一致，业务亮暗、54个抽屉场景、动态背景开合/同视频节点/同Audio通过。隔离Edge两轮动态背景rAF 95分位42.4/54.5ms降为18.3/18.3ms；实际帧率/体感受设备与素材影响。
- 真实WebView2开发版1420已重新打开，两个导航滤镜均为一次折射、背景持续播放，隐藏播放器背景暂停。未修改Rust/CSS/账号/数据库或打包；长期体验待人工验收。详见docs/PERFORMANCE_OPTIMIZATION.md及PROJECT_SUMMARY.md7.70。

## 八十、应用拖动与默认名称排序（2026-10-25）

- 用户要求两处应用列表可拖动并注意动效，后补充默认按汉字/英文首字母排列。现默认中文拼音与英文统一A–Z，分类内部和常用列表各自保存自定义顺序；标题圆箭头恢复各自默认排列。
- 整行鼠标拖动/触屏手柄/键盘上下移动、6px防误触、邻项让位/160ms归位、边缘自动滚动、Esc/失焦/关闭取消已实现。只在松手后保存wb_apps，失败恢复原顺序并提示，拖动尾随点击不启动应用。
- 单个活动rAF仅更新transform/滚动，起拖缓存几何、结束清理；保持现有动态背景单折射策略，不改播放器/账号/Rust/SQLite。增加tiny-pinyin固定依赖与512项名称键缓存；默认单字读音，无多音词语义识别。
- 386前端测试/41文件及构建通过；隔离Edge亮暗×1440/960宽、默认与合成动态背景拖动验证通过，含变高条目、刷新、恢复默认、键盘、失败回退和45项自动滚动。拖动期间0 React提交/0存储写入；默认背景rAF间隔95分位18.3–18.4ms，有限合成测试不代表全部实际素材性能。
- 修改前dc823f2、工作区干净，app-reorder-20261025/before.bundle已验证。现有1420开发服务保持，真实WebView2手感/触屏硬件待人工体验；未自动改个人偏好、未打包。详见docs/APP_SORTING.md及PROJECT_SUMMARY.md7.71。

## 八十一、全项目审计修复（2026-10-26）

- 用户已授权全部解决原审计 A01–A12、R1–R5；原审计与红测试检查点 2194791，恢复包 audit-fixes-20261026/before.bundle 已验证。修复映射及范围以 docs/PROJECT_AUDIT_FIXES_20261026.md 为准。
- 业务 JSON 备份包含账户/附件/ID，支持校验后恢复；旧导入数据先预览后事务修复。任务勾选串行与期望内容比较，保留 CRLF；删除父任务提升子任务，撤销保留身份/附件/关系。新增 V18 修复悬空/自身父引用，旧迁移不改。
- Agent 写入和审计、撤销和状态分别同事务，多项失败明确已完成内容。报告/纪念日失败保留；空应用列表不重置，损坏配置保留恢复副本。默认中文拼音/英文 A–Z 与两处独立拖动保持。
- 本地曲目合并更新媒体事件身份与加载中键，取消加载后可重试；日期/CSV 金额/iCal 全天与时区修复。Windows ShellExecute 替代 cmd，显式目标优先且保留快捷方式参数/目录。asset 完整 GET 上限 32 MiB，Range 1 MiB、四路读取；跨日和恢复事件刷新、空闲时段计算覆盖完整时长。
- 等价 CSS 重复块移除；Agent 领域逻辑拆分，LocalPlaylists 可读化，删除无调用 MyPlaylists/chat_with_tools；保留播放器单例、取消、既有功能和历史迁移。
- 430 前端/48 文件、232 Rust/7 忽略、严格 Clippy、前后端构建通过。npm audit 全依赖 0，Vite 8.3.5、undici 8.12.3、source-map-js 1.2.2；Cargo.lock 保留。既有 MSVC 链接提示和 Vite 大 chunk 提示未屏蔽。
- 亮暗双尺寸恢复/旧数据预览与拖动检查通过，八组播放器布局无溢出；隔离原生 40 MiB WAV、八路 Range、暂停/seek/合并后自然续播及 LNK 参数/工作目录通过。使用隔离数据库和合成媒体，不借个人凭证做测试；未重新验收三平台真实账号、多日续期或生成安装包。
- 最终静态与动态背景排序均通过亮暗双尺寸复测；视频确认播放，拖动期间 0 React 提交/0 存储写入。动态有限采样 P95 18.3–24.3ms，不作所有素材稳定帧率保证。脚本使用已有有效 WebM，生产背景实现未改。

## 八十二、Agent 模型与用量（2026-10-27）

- 用户授权模型自动更新、手动选择与思考强度、分周期 Token 图。基线 c45420d，agent-models-20261026/before.bundle 已验证。
- 默认 deepseek-flash 稳定别名，官方目录读取模型/模态/强度；保存失败或目录失败保留原设置。每轮工具流程固定选项，等待确认期间禁止切换；Pro 不接收含图片会话。
- SSE 保留并回传工具需要的 reasoning_content，截断工具调用不执行。采用官方输出预算默认值与10分钟生成超时，原取消/隔离不变；复盘生成共用模型偏好。
- Rust 在完成回答后持久化返回的 usage，连接测试与复盘也记账；前端不再重复写入。已有账本保留；统计含今天的7/30本地自然日及累计，缺失 usage/中断不估算，不等于平台账单。移除硬编码费用估算。
- 438前端/50文件、236 Rust/7忽略、严格Clippy与构建通过；最终前端使用maxWorkers=2，原断言及超时未放宽。亮暗双尺寸完整页/设置/抽屉12张截图和浏览器参数、持久化、图表检查通过。
- 原生Rust官方目录成功；Flash low 合成工具两次往返成功，API与SQLite均增加708 Token。未发送业务数据，Key不出Rust/官方请求；Pro及其他思考等级未分别付费实测。未打包；详见 docs/AGENT_MODELS_USAGE.md。
