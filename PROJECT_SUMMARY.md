# 个人工作台：项目现状与续接记录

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

> **最新视觉（2026-10-23）：品牌胶囊按网易云红/酷狗蓝/QQ绿显示；账号卡片登录状态移到标注列，最右独立会员徽标，可靠数据缺失不冒充普通。新增会员后台读取、账号代际隔离及缓存；355前端覆盖/215 Rust、严格Clippy/构建及36张截图检查通过。详见7.64。**

> **最新源码（2026-10-23）：右侧歌单四平台页签、官方图标名称胶囊、QQ官方搜索/歌手/个人歌单/账号窗口/播放已接入。QQ个人歌单完整读取、公开106首分页、CDN206、原生单Audio播放与seek通过；354前端/213 Rust、严格Clippy及构建通过。详见7.63与docs/QQMUSIC_ONLINE.md。本条覆盖历史QQ删除/暂停范围，LX仍不恢复。**

> **最新源码（2026-10-20）：在线完整搜索列表、同名歌手卡片及歌手主页已实现；真实IPC曾沛慈50首，337前端/173 Rust、严格Clippy及构建通过。开发版供人工验收，详见7.57和docs/NETEASE_ARTISTS.md。**

> **P5.0（2026-10-17）：用户已授权完成全部四项任务；当前仅本地曲库与网易云官方通道。酷狗/QQ音乐/LX解析及JS引擎依赖已删除，V17删除插件注册表并过滤旧来源；多文件/原生拖拽导入、500px JPEG封面、歌单批量添加和无直链温和提示已实现。最终验证及限制见7.51、docs/P5_LOCAL.md；本条覆盖历史音源能力及阶段等待描述。**


> **2026-10-16 LX删除音源已实现：确认删除、安全回收运行任务和媒体会话、注册/全部版本及无共享引用脚本清理，失败清理可重试。364前端/257 Rust、严格Clippy及构建通过，真实dev联调通过，用户人工界面验收待完成。见7.50/AGENTS第五十九节。**

> 更新日期：2026-10-12。项目目录：`WORKBENCH_ROOT\workbench-tauri`。
> **当前交付：已完成下表所列全部功能；P4.5 已完成，用户于 2026-10-11 明确确认全部验收通过。Windows x64 NSIS release 已成功打包（34.27 MiB），产物与校验值见 7.32。**
> 本文件与 AGENTS.md 同时保存在工作区根目录和 workbench-tauri 仓库中，仓库副本纳入 Git。续接先读本节、7.32 和 AGENTS.md 第四十一节。

> **状态以本节及 7.32 为准。后续章节按实施时间保留；旧测试数量、“尚未实施/待验收/未打包”及撤回方案均为当时记录，不代表当前版本。**

> **后续源码增强：动态照片JPG、独立背景声音与自动应用图标见7.33；WorkBuddy图标与添加窗口关闭回归修复见7.34。本轮原生人工验收待确认，7.32安装包未重打。**

> **QQ音乐第二阶段源码已完成：V13、四源MusicService/队列/搜索/HMR与QQ标签，侧栏复用官方图标；312前端/175 Rust、构建及严格Clippy通过。tauri dev保留待人工验收，真实搜索仍有接口/签名限制。当前续接见7.36、AGENTS.md第四十五节及docs/QQMUSIC_PHASE2.md。**

## 1. 当前状态与重要边界

> **账号最新契约（7.38）：非空Cookie先存SQLite/V14为未验证，后台独立验证；失败不阻止保存、不清空输入。四状态标签、温和Toast、酷狗重复字段容错已实现，325前端/194 Rust及构建/严格Clippy通过，原生dev保留待人工验收。覆盖此前严格验证后保存的历史描述。**

> **LX第二阶段最新续接（7.39）：已按用户授权进入引擎准入，基线325/194；本小步完成后等待用户验收，再继续Supervisor/Job Object和V15。历史“LX尚未开始/未授权”不再代表当前范围。详细执行计划和证据见docs/LX_PHASE2.md。**

> **最新源码：官方通道/媒体会话第一阶段已实现，待人工验收（7.37）。QQ官方候选搜索与酷狗歌词已联网验证；loopback代理真实Edge播放/seek通过；319前端/188 Rust、构建及严格Clippy通过。三平台实际VIP/匿名免费直链尚未端到端验收，LX阶段未开始。**

- Tauri v2 + React 19 + TypeScript 6 + Vite 8；SQLite 经 tauri-plugin-sql 管理。
- P0/P1 的持久化、事务、取消与错误隔离已完成；P2 结构拆分和发布门禁已完成；P3 音乐适配层和本地曲库已完成并验收；P4.1–P4.4 的系统集成、元数据/封面、歌词和歌单已实现并纳入当前交付；P4.5 已完成并全部验收通过。
- P4.5发布基线为297前端/140 Rust；P5当前为313前端/160 Rust常规测试，另1项真实浏览器媒体代理测试通过。严格Clippy、前后端构建及原生三格式播放通过，详见7.51。打包继续由前端构建hook强制把关。
- 用户的 P4.5 人工验收与自动化证据分开记录。模拟 IPC、浏览器和本地 Rust 测试不代表所有在线账号/CDN、全部 MP4 编码、所有物理媒体键或所有设备均已逐项端到端测试。
- 发布入口已建立：package.json 的 `release` 为 `tauri build`，`beforeBuildCommand` 为 `npm run build`；直接打包也经过构建门禁，`frontendDist` 仍为 `../dist`。
- Git 仓库位于 workbench-tauri，工作区父目录不是仓库。稳定功能基线为 319ba0a；本轮纳入末尾两处文字细节与完整交接文档，随后正式发布。提交与工作树状态以实际 Git 为准。

### 1.1 全部已完成功能清单

| 模块 | 当前已实现并保留的功能 |
| --- | --- |
| 今日工作台 | 今日聚焦、逾期待办、今日待办与日程汇总、快捷创建与完成操作。 |
| 日程与纪念日 | 月/周/日程列表、日期跳转、日程增删改与移动、当日待办、农历信息、年度纪念日及提前提醒。 |
| 待办 | 待办/进行中/已完成看板，卡片拖动、优先级/截止日期、编辑删除与完成状态持久化。 |
| 资金 | 快速记账、账户管理、收入/支出流水、月度概览、分类占比和预算；金融配色遵循涨红跌绿。 |
| 任务计划 | 读取 Markdown 勾选任务、分组和进度统计、定位未完成断点、标记完成写回与手动重读。 |
| 复盘 | 基于日程/待办/收支生成周报和月报、SQLite 保存、查看和删除历史报告。 |
| DeepSeek Agent | 流式聊天、附件入口、本机 Key 配置/连接测试/余额与用量统计、业务查询及写操作确认卡片、操作记录/撤销、记忆；停止生成、请求代际和监听清理。依赖有效 Key 与网络，语音入口取决于 WebView 支持。 |
| 桌宠 | 透明视频鲸鱼娘、待机/点击回应/动作菜单、拖拽、台词和交互；Portal 浮层与清理机制。 |
| 应用与全局操作 | 内置/自定义应用、分类层级、常用收藏、编辑/排序/启动、全局业务搜索、快速记账快捷键、快捷键帮助、Toast 与提醒。 |
| 偏好与数据 | 亮暗主题、减少透明/动态效果、启动锁；含账户/附件的业务 JSON 备份恢复与旧数据修复预览、CSV 账单、ICS 日程及 JSON-LD 导入，CSV/iCal/Markdown/JSON-LD 导出；最近 7 份日期快照与确认清空。启动锁是本地口令门禁，不是数据库加密。 |
| 一致性与架构 | SQLite 成功后才提交 UI；批量操作真实事务、失败保留原数据；模块化 hooks/呈现组件、IPC 注册、参数化 SQL、原子文件替换、窗口/requestId 取消和 SSE 正确解码。 |
| 音乐与播放 | 本地曲库与网易云/酷狗/QQ 官方通道、分源队列；搜索/歌手/歌单/歌词、账号维护与会员展示。保持单 Audio、暂停/seek/取消；无可用直链温和提示，LX 不恢复。 |
| 播放器生命周期 | 全局唯一 HTMLAudio、HMR owner/释放、媒体代际和播放意图、迟到结果过滤、暂停不续播；队列删除非当前项不重启音频。 |
| 本地曲库 | V9索引、目录及多文件原子导入、原生窗口拖拽、标签/同名LRC、去重和受控asset/Range/seek；MP3/FLAC/OGG原文件播放，加密格式跳过。右键添加歌单/仅移除索引，不删音频。 |
| 元数据与封面 | V10手动编辑及重扫保留；V11内嵌/sidecar/手动封面，新封面压缩为最大500px JPEG，旧PNG兼容；Ogg标签及内嵌picture验证通过。 |
| 歌词 | 本地同名 LRC、后加文件读取/重扫原位刷新、自动唯一候选补充、V12 SQLite 缓存及手动绑定、候选预览/原生 LRC 导入/恢复自动/重新加载、高亮/渐隐/长句/平滑跟随、点击含 0 秒 seek、Pointer 拖动浏览/时间预览。拖动不自动 seek，松开恢复跟随。 |
| 歌单与 M3U/M3U8 | V12 本地歌单创建/重命名/删除、去重追加/移除、右键添加或新建并添加、即时刷新、失效快照/跳过、按音源播放；网易云歌单独立页签；M3U/M3U8 原生选择、编码/路径解析、有效/失效预览后原子导入、按顺序原子导出。在线条目导出稳定页面链接，不是第三方通用音频直链。 |
| Windows 集成 | 托盘显示/隐藏/播放控制/退出、全局媒体键、普通键盘焦点规则、Windows SMTC 元数据/封面/控制桥接与降级；始终通过现有前端播放器执行，未另建播放引擎。 |
| 全局 UI | 六主入口、双轨悬浮侧栏、三级应用导航、折叠/居中/响应式与播放岛避让；全局胶囊和普通/全屏播放器、黑胶纹理/唱针动画、布局测量、左侧歌单/右侧队列互斥抽屉与顶层 Portal。 |
| P4.5 液态玻璃 | 侧栏及全局/播放器胶囊限定使用 3px blur + SVG 位移折射/RGB 色差、低透明染色、边缘高光和阴影；亮色仅增强文字/图标，保留通透材质；尺寸/DPR 更新、无逐帧复制页面、失败降级/清理与减少透明偏好。 |
| P4.5 独立背景 | 主界面和播放器分别选择/恢复 JPG/JPEG/PNG/GIF/MP4，本机路径配置、原生选择 token、原子保存与单文件授权；背景独立 fixed/absolute 底层、cover、原图色彩，无全局蒙层且不占布局；失焦/隐藏/遮蔽/减少动态暂停，歌词保持透明。 |
| P4.5 品牌图标与收尾 | 爱奇艺、优酷、腾讯视频、哔哩哔哩、网易云音乐、QQ音乐、酷狗音乐、ChatGPT、DeepSeek、Kimi、豆包的本地品牌图标；分类回退、上传/恢复/持久化；修复抽屉定位、原有歌曲信息可读性/防压缩、歌名裁切阴影框和亮色空队列提示，移除全部液态玻璃 DEV 入口。 |
| 工程交付 | 两个lockfiles、迁移V1–V15/V17–V18；测试、严格Clippy、构建及开发烟测。P4.5已发布，P5本轮未生成安装包。 |

### 1.2 当前实现边界

- 当前保留本地曲库及网易云/酷狗/QQ 官方通道，LX 与第三方解析不恢复。不支持/不承诺任意远端 URL 导入、未登记库外文件直接播放、后台目录监听/路径自动迁移、所有网络源均可用或 MP4 任意编码。真实账号与续期边界见 7.69，本轮审计修复见 7.72。
- 个性化背景限制、M3U 编码/体积限制、文件授权与 SQLite 事务约定见 7.20、7.27–7.32 和 AGENTS.md；不要通过扩大 asset scope 或全局遮罩修复局部视觉。
- 历史章节保留问题定位和验证证据；最终材质是通透玻璃，82% 实底和全局背景蒙层均已撤回，DEV 预览已移除。

## 2. P0：持久化与界面一致性（已完成）

### 2.1 全局状态写入必须等待成功

涉及 `src/hooks/useAppState.ts` 及 App、Modal、FinanceView、AgentView 等调用方。

- 业务写入回调改为返回 Promise。创建、更新、删除、切换待办状态、移动日程、关注、账户、预算等操作等待 SQLite 成功后才更新 React 状态和 localStorage 缓存。
- 加入写入串行队列，等待数据库初始化；通过 stateRef 即时提交已保存结果，防止连续切换操作读取旧状态。数据库不可用时明确拒绝写入，不能静默返回成功。
- 初始化 Promise 用 ref 复用，避免 React StrictMode 重复初始化。加载覆盖账户及 meta；合法的空数据库不能再次播种默认数据。
- `initialized`、`budget`、`reduceTransparency`、`taskFile` 等 meta 参与判断已有状态；预算 0 不再被默认值 5000 覆盖。
- 撤销也先等待重新写入成功。SQLite 是权威数据源；缓存失败记录错误，不能伪装成 SQLite 写入失败或回退到错误的旧状态。
- Modal 保存失败保留弹窗和输入；成功后才关闭。FinanceView 成功后才清空输入；Agent 工具、撤销和本地规则等待业务写入后再报告成功。

### 2.2 批量写入与事务

涉及 `src/lib/db.ts`、新增 `src-tauri/src/persistence.rs`、`lib.rs` 命令注册。

- 普通写入与批量语句使用一致的参数化 SQL；数据库未就绪时 requireDb 明确抛错。
- `bulkWrite` 将四张业务表的清理、记录写入、设置和初始化标记放进同一事务；任一语句失败回滚。
- `appendRecords` 原子追加导入记录，不先删除旧数据。`saveSettings` 原子写入 meta；`clearAllDb` 原子清理业务表并保留已初始化标记。
- 新 IPC `execute_transaction` 从插件管理的 `DbInstances` 取得 `sqlite:workbench.db` 的现有 SQLx pool，开启一个事务，所有 SQL 都在该事务连接执行，提交成功后才返回；回滚失败也传播错误。
- **关键陷阱：不能在前端连续调用 Database.execute('BEGIN') / 多条 SQL / 'COMMIT' 来模拟事务。** 插件通过连接池执行，独立调用不保证落到同一连接。也不要另外打开不同路径的数据库。
- Rust 新增直接依赖 sqlx（SQLite、runtime-tokio），同步更新 Cargo.lock。

### 2.3 导入与清空

涉及 `src/components/views/SettingsView.tsx`、`src/lib/dataActions.ts`、useAppState。

- CSV、ICS、JSON-LD 先通过现有 import 解析器及 collector 收集记录，解析过程中不写数据库；随后统一 await `importRecords`。事务失败不追加任何记录，也不提交 UI/缓存变化。
- 成功数量仅在写入完成后展示；失败显示错误。busy ref 和禁用按钮防止导入/清空重叠。
- 清空确认后 await `clearData`，成功后才刷新页面；失败不刷新。`clearAndReload` 封装这个顺序。
- 清空标志在执行和等待刷新期间阻止新写入，失败时解除。不要删除缓存初始化信息导致刷新后又播种示例数据；清空保留设置和空状态。

### 2.4 P0 验收与测试基础

硬性标准持续有效：**保存失败不能显示成功；导入失败保留原数据；清空完成后才能刷新界面。**

加入 Vitest、Testing Library、jsdom、`vitest.config.ts` 和 `npm test`，同步 package-lock.json。P0 最终前端 25 项测试及 Rust 2 项真实 SQLite 事务测试通过，前后端构建通过；P1 已扩充到下述 35/10 项。

## 3. P1：错误处理与请求生命周期（已完成）

### 3.1 后端请求取消与流式解析

新增 `src-tauri/src/requests.rs`、`src-tauri/src/sse.rs`，修改 deepseek.rs、music.rs 和 lib.rs。

- lib.rs 注册 Requests 管理状态及 `cancel_request`。后端以 `(window label, request ID)` 区分请求，AbortHandle/Abortable 包装网络 Future，结束通过 RAII 清理。
- 拒绝重复活动 ID，校验 ID 非空且长度不超过 128；为“取消先于启动到达”保留取消标记，TTL 120 秒、最多 1024 条，避免跨窗口误取消或无限增长。新增 futures-util 依赖及锁文件更新。
- SSE 先按字节缓冲形成完整行/事件，再解码 UTF-8；支持 CRLF、多行 data、结束尾段，单事件上限 1 MiB。不能每个网络 chunk 使用 from_utf8_lossy，中文字符会被拆坏。
- completion 累积器对无效 JSON、服务错误和非法工具索引返回错误，按索引合并 tool name/arguments 片段；流式响应必须看到 `[DONE]`，提前 EOF 不能当成功。
- `chat_stream` 要求 request_id；所有 `agent-delta`、`agent-done`、`agent-error` 事件都带 `requestId`。error 带 error/cancelled，done 带 content/tool_calls/usage。发送事件失败和 IPC 失败均传播，前端负责去重。
- 余额和音乐 search/play_url/lyric/my_playlists/playlist_songs 支持可选 request_id；原调用仍兼容，前端新调用使用 RequestScope。

### 3.2 后端文件与账号错误处理

新增 `src-tauri/src/files.rs`，修改 deepseek.rs、music.rs、lib.rs。

- HTTP client 构建失败直接返回错误，不回退成未配置超时的客户端。清理后端 needless borrow 等 lint。
- app_config_dir 解析失败明确报错，不回退到 cwd。仅 NotFound 代表未配置/不存在；权限、读取、解析等错误向上返回。
- 密钥写入走同目录临时文件原子替换，区分缺失和空 key；删除仅忽略 NotFound。
- 音乐 cookie 读取返回 Result<Option<...>>，损坏 JSON 不能被当成空配置并覆盖；保持旧格式兼容，保存校验平台，Mutex 保护读改写并原子保存。has_api_key/has_music_cookie 成功仍返回布尔值，错误可被 UI 展示。
- atomic_write 用唯一临时名、create_new、write_all、sync_all、关闭文件、rename；替换失败保留原文件，临时清理失败也报告。
- 快照校验真实 YYYY-MM-DD 日期；只轮换符合 `snapshot-日期.json` 的普通文件，保留最近 7 份，目录遍历/读取/删除错误传播。useAppState 明确提示“数据已加载但快照失败”。
- **P1 当时边界：save_snapshot、启动器、迁移仍在 lib.rs；P1 只是把文件公共逻辑抽到 files.rs（P2 已继续拆分，见第 5 节）。通用 read_file/write_file 的任意路径能力、cmd /C start 启动逻辑尚未进行权限边界重设计。**

### 3.3 播放器请求 ID、取消和过期过滤

涉及 `src/lib/requests.ts`、`src/lib/player.ts`、`src/components/MusicPlayer.tsx`。

- RequestScope 用逻辑代际 ID 判断当前任务；每次 IPC 另生成 UUID，跟踪未完成请求。cancel 先失效当前任务，再向后端发送取消；旧结果不会进入当前 UI。
- **保留 `export const player = new PlayerEngine()` 的全局单例和常驻 HTMLAudio。** 类导出用于测试，不代表允许各组件新建播放器。
- 切歌取消旧直链、酷狗回退搜索和歌词；每个 await 后检查当前任务。旧请求错误和 finally 不能覆盖新歌状态；歌词失败可见。
- cancelPending/加载时切换能停止请求；播放尝试代际过滤同一 URL 的迟到 play 错误；加载期间忽略旧 ended/error 回调。
- MusicPlayer 搜索和歌单使用独立 scope；换音源/查询、关面板/卸载取消 UI 请求；过期歌单结果不能触发播放。关面板不停止当前音乐、不销毁全局 player。
- 账号读取/保存失败显示错误，仅保存成功后更新登录状态/输入；持久化 cookie 写入不作为可取消网络请求处理。

### 3.4 Agent 请求隔离、停止与工具续接

新增 `src/lib/agentStream.ts`，修改 `src/components/views/AgentView.tsx` 和 SettingsView。

- 每个 Agent 视图拥有独立 controller；完成监听器注册后才启动请求，避免快速事件丢失。
- 按 requestId 过滤 delta/done/error；两个 Agent 面板不会互串。区分 streaming/handling，重复 done、event 与 IPC 双重错误去重，迟到 IPC 拒绝不会污染后续请求。
- 提供“停止生成”；stop/dispose 清理监听，包括卸载后才完成注册的监听器。取消后重置 loading/文本/待确认操作，未完成工具调用不保留到下一轮。
- 异步 done/工具执行前后检查当前代际；mounted/epoch/confirmPending 防止重复确认和停止/卸载后的继续请求；余额读取也支持取消和过期过滤。
- **取消不会回滚已经提交或已开始的业务写入。** 停止后禁止继续工具链；业务数据库事务遵守 P0 成功/失败语义。
- 初始 key、余额错误显示；附件 FileReader error/abort 收敛处理，避免流程悬挂。

## 4. 验证基线与执行注意事项

所有 npm 命令在 `WORKBENCH_ROOT\workbench-tauri` 执行；Cargo 命令在其 src-tauri 子目录执行。

```powershell
# 项目目录
npm test
npm run build
# src-tauri 目录，Cargo 检查按顺序执行
cargo test --offline --locked
cargo clippy --offline --locked --all-targets -- -D warnings
cargo build --offline --locked
```

- P0/P1 记录：35 项前端、10 项 Rust 测试通过；当时构建和 Clippy 通过。P2 当前结果为 47/10 项，见第 5 节。offline 依赖本机缓存，缓存缺失时明确说明原因，按实际环境恢复依赖后重试，保留 lockfiles。
- 7 个前端测试文件：useAppState.test.tsx、db.test.ts、dataActions.test.ts、saveUi.test.tsx、agentStream.test.ts、player.test.ts、agentUi.test.tsx（位于 tests/）。覆盖失败保存、导入回滚、清空刷新顺序、多 Agent 隔离、监听先注册、迟到清理、重复事件、取消工具续接及旧 URL/歌词/play 错误。
- Rust 测试覆盖事务回滚、窗口隔离/提前取消、SSE 中文字节/CRLF/多行/尾段/错误/工具片段、有效日期/路径穿越、Windows 只读替换失败保留旧文件及清理、快照轮换、损坏 cookie。
- Rust build/test 仍可能输出 MSVC linker_messages 的“正在创建库 …dll.lib 和对象 …dll.exp”警告信息；这是链接器输出，严格 Clippy 已通过。不要宣称 cargo build 完全零 warning，也不要通过全局屏蔽警告掩盖问题。
- 曾遇 npm 安装 ECONNRESET，重试成功；保留 package-lock.json/Cargo.lock，不因网络波动随意替换依赖版本。Cargo test/clippy/build 并行会争用构建锁，应顺序执行。
- Python 不在 PATH；需要 UTF-8 脚本可使用 `%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe`。中文文本读写显式 UTF-8，避免 GBK 编码失败。
- 曾使用 DeepSeek 子 Agent 做只读审计；工具/编码限制可用带行号的非敏感源码片段续接。审计结论需主模型结合调用方验证，不能把已被 catch 收敛的问题或未验证的迁移猜测直接算成缺陷。不要向外部模型发送 key、cookie、.env、个人数据库或备份。
- 原有 CSS/WebView2/音乐 API 踩坑见 AGENTS.md，继续有效。

## 5. P2：职责拆分与发布门禁（已实施）

用户已明确确认方案，按后端→前端→发布入口顺序实施。每步完成后均运行对应测试。

### 5.1 后端结果

- `src-tauri/src/snapshot.rs`：save_snapshot 命令、日期校验、快照轮换；保持应用数据目录 snapshots/、有效日期规则、最近 7 份及错误传播。
- `src-tauri/src/launcher.rs`：launch_app 与 Windows 开始菜单快捷方式查找，保持原直启/回退行为及 lnk API。
- `src-tauri/src/migrations.rs`：原 V1–V8 SQL 与 migrations() 列表构造。提取时逐段比对 SQL 常量；版本、描述、顺序和内容保持一致。
- `src-tauri/src/files.rs`：read_file、write_file、default_task_file 及公共原子读写；默认任务路径逻辑不变。
- `src-tauri/src/lib.rs`：模块组合、Requests 状态、插件和 IPC 注册；注册路径改为模块限定名，所有 IPC 名称及注册顺序不变。
- 原有两个文件/快照测试随职责移入 snapshot.rs，全部 10 项 Rust 测试保留。原有 persistence/requests/sse/deepseek/music 逻辑保持。

### 5.2 前端结果

- `hooks/useNavigation.ts`：view、导航/分类展开、日历/待办/资金筛选、Agent 抽屉状态；切页不丢失筛选。
- `hooks/useApps.ts`：唯一应用列表状态、增删改/星标、持久化与统一启动失败回调。ref 保持连续操作读取最新列表，不在 React state updater 中执行持久化。
- `components/navigation/Sidebar.tsx`：侧栏呈现和导航/启动入口；与应用管理共享 useApps。
- `hooks/useReminders.ts`：保留 30 秒日程检查、提醒去重及每日逾期标记；计时器卸载清理，权限 await 后过滤卸载或数据变更前的旧检查。
- `hooks/useAppDialogs.ts`、`components/AppDialogs.tsx`：记录 Modal、全局搜索和快捷键帮助的状态/组合；监听正确清理，保留 Promise 保存契约。
- `components/AppsManagerDialog.tsx`：应用管理表单；组件常驻并通过 open 控制展示，保留关闭再打开时的编辑状态。
- App.tsx 从约 470 行缩减至约 200 行，保留根布局、useAppState、主题、锁屏、任务计划加载和视图组合。
- **MusicPlayer 与 player.ts 实现未改动**。MusicPlayer 仍处于稳定根层、不按 view 重挂载，继续使用全局 player 与同一个 HTMLAudio。
- CSS 未改；新增 DOM 测试覆盖亮/暗主题标记和播放器稳定性，不等同于原生 WebView2 全界面人工视觉验收。

### 5.3 发布门禁结果

- package.json 新增 `"release": "tauri build"`；在项目目录执行 `npm run release`。
- tauri.conf.json 恢复 `"beforeBuildCommand": "npm run build"`；统一入口或直接 `npm run tauri build` 均只经 hook 构建一次前端。
- 前端失败停止 Tauri 构建，磁盘旧 dist 不能被当作成功构建结果继续打包。Vite/rolldown 偶发失败需要处理或重试，不再绕过 hook。
- tests/releaseGate.test.ts 在临时隔离项目中运行真实 npm/Tauri CLI，复用实际入口脚本和实际配置；模拟前端退出 42，同时预置旧 dist。两个入口均验证失败退出、hook 确实执行、未创建 Rust target、旧 dist 未被修改。
- 发布门禁测试需要已安装项目依赖及 npm 环境，使用 `npm test` 执行。临时文件清理验证路径在 temp 目录且符合专用前缀。
- 本轮未执行成功路径的完整 NSIS 发布，也未做签名。不要将失败门禁测试或 debug Rust 构建描述成安装包已生成。

### 5.4 新增验证与最终结果

保留前端原有 35 项、Rust 原有 10 项；新增 12 项前端测试：

- reminders.test.tsx：4 项，StrictMode 去重/计时器清理、卸载后权限返回、移除日程后的旧检查、跨挂载每日逾期去重。
- appComposition.test.tsx：4 项，真实 App + MusicPlayer 在亮/暗主题下跨页/关闭保持一个 Audio 及播放位置；真实 App 弹窗失败保留输入、重试成功关闭；快捷键清理及当前回调。
- apps.test.tsx：2 项，连续应用编辑/星标/删除共享持久化状态；启动失败反馈。
- releaseGate.test.ts：2 项，真实 release 和直接 tauri build 失败门禁。

最终验收命令：`npm test`（11 文件/47 项）、`npm run build`、`cargo test --offline --locked`（10 项）、`cargo clippy --offline --locked --all-targets -- -D warnings`、`cargo build --offline --locked`。上述最终验收已全部执行并通过；MSVC linker_messages 的既有链接器输出仍出现，严格 Clippy 通过。本轮未产生 NSIS 安装包。

后续可考虑任务计划加载单独 hook、应用偏好保存失败可见性、原生界面人工验收、实际 NSIS 发布与 CI；不要把新音乐源、登录体系或权限边界重设计混入此次职责拆分。

## 6. 点击播放延迟优化（2026-10-06）

### 已完成改动

- music.rs 的 mclient 改为 OnceLock<Result<Client, String>>，复用同一个 reqwest Client/连接池；初始化失败仍明确返回错误。连接超时 3 秒，一般 API 仍保留 15 秒请求超时。
- 酷狗三个直链接口每个最多 2 秒，整体网络解析最多 5 秒；timeout_at 覆盖发送、读取 JSON 和解析，超时丢弃未完成 Future。保留三个接口的顺序、cookie/Referer 和现有前端网易云回退。
- 新增直接 tokio time 依赖及 Cargo.lock 更新；没有新建后端音频全量缓冲或 Buffer IPC，Rust 仍只返回 URL，由 WebView Audio 加载音频。
- player.ts 按 source/id/localUrl 合并同曲加载任务，包括直链请求和 audio.play 等待阶段。重复选择已加载同曲保持音频位置；next/prev/ended 可明确重播，单曲循环不能被合并成无动作。
- 直链缓存仅在内存，TTL 60 秒、最多 64 条；保留回退实际歌曲信息及提示。过期、播放失败或媒体错误使缓存失效。账号保存成功（含清除 cookie）调用 invalidateUrls，清空全部直链并取消未完成播放请求，旧账号迟到结果不能回填缓存；已经播放的音频继续。
- toggle 暂停恢复直接使用现有 Audio，不触发直链/歌词 IPC，即使缓存已过期。自动播放被拒绝后允许用户手势恢复已设置的媒体；保留迟到错误代际过滤。
- 新增 hooks/usePlayerValue.ts，以 useSyncExternalStore 订阅稳定的基础值/引用。components/music/PlayerParts.tsx 拆出 MusicProgress、MusicControls、MusicLyrics、MusicSong、MusicQueue、MusicError。
- MusicPlayer 父面板只订阅当前歌曲；时间更新主要重绘进度，歌词只在文本/当前行变化时更新，队列和控制区不因 timeupdate 重绘。保留歌词滚动保护、现有 CSS、面板互斥和全局单例。
- 队列删除改为引擎方法 removeFromQueue：删除非当前歌曲不重启当前音频，删除当前项选择相邻项，删除最后一项停止并清理显示。

### 验证及边界

- 保留原有 47 项前端与 10 项 Rust 测试。
- player.test.ts 新增 11 项：重复点击/播放启动等待合并、缓存 TTL、酷狗回退缓存、失败/媒体错误失效、账号变化及迟到过滤、暂停恢复、自动播放拒绝后恢复、队列删除不断播、单曲循环重播。
- playerRendering.test.tsx 新增 3 项：用 React Profiler 验证进度更新不提交队列/控制/未换行歌词；卸载全部订阅且音乐不断播；账号保存仅成功后失效缓存。
- Rust 新增 3 项：同一客户端与同一真实本地 TCP 连接复用；总预算约束及超时 Future 清理；接口失败回退并在首个成功时停止。Windows 接收的 socket 需要显式设为阻塞再使用 BufReader，否则测试夹具会报 WouldBlock，已修正。
- 最终 npm test（61 项）、npm run build、cargo test --offline --locked（13 项）、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked 均通过。Rust build/test 仍有既有 MSVC linker_messages 输出。
- 5 秒是酷狗接口解析预算，**不是点击到出声的总时间上限**，后续网易云回退与 WebView 音频缓冲还可能等待。本轮没有真实账号/CDN 出声时延实测，也未生成安装包，不能宣称已经验证秒播。

---

## 7. 酷狗现状与 P3 设计（2026-10-07，待确认实施）

- 用户实测 music_play_url 返回“酷狗直链解析失败或超时，建议换网易云源”。决定暂停酷狗 VIP/高级 API 逆向投入；此响应本身不能区分版权、签名、风控或网络原因。
- 保留现有友好提示、2 秒单接口/5 秒总解析预算与网易云回退。旧 md5(hash + kgcloudv2) 签名处已标记 `TODO: 酷狗高级API待后续更新`；本轮不修改运行行为，不增加高级签名模拟。
- P3 进入设计阶段，**适配层、V9 迁移、文件权限和曲库功能尚未实施，须用户确认本轮方案后开始**。
- 完整可提交设计位于 `workbench-tauri/docs/P3_PLAN.md`：TrackRef 按 source + sourceTrackId / 本地 UUID 区分；Track 元数据与 PlaybackResource 临时播放地址分离；统一搜索、播放、歌词、账号和能力声明。
- 前端 MusicService 统一适配器、缓存/合并和回退；player 保留唯一 Audio 与媒体生命周期。后端按源拆分，保留现有 IPC 兼容包装、连接池和请求取消。
- 本地 V9 新增目录、曲目、目录成员三表，规范化路径去重，保存元数据/路径而非 Blob URL；后台扫描暂存后事务提交，失败或取消保留旧索引，重启恢复曲库而不自动播放。
- 本地播放采用原生选择器与受限 asset protocol，只授权登记曲目；不整文件 Buffer IPC、不开放全盘 scope。缺失/不可读文件友好提示，从曲库移除不删硬盘文件。
- 顺序：适配层与网易云兼容 → 本地索引/原子导入 → 本地播放与 UI。保留 61/13 测试基线，补充适配器契约、迁移/扫描失败、重启、路径和原生播放验证。
- 本轮重新运行 npm test（12 文件/61 项）、npm run build、cargo test --offline --locked（13 项）、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked，全部通过；保留既有 MSVC linker_messages 提示。检查 Git diff 未涉及旧业务迁移、数据清空、发布配置或播放器实例重建；未生成安装包。

### 7.1 P3 阶段一已实施，等待人工验收

- 用户已批准 P3 总体设计，并明确每阶段必须启动 tauri dev、等人工验收确认后才能继续；本轮只实施阶段一。
- 新增前端 lib/music/types、bridge、context、errors、service、adapters；MusicPlayer 的搜索、账号与歌单及 player 的播放/歌词走适配层，原 IPC 名称和参数兼容。
- MusicService 接管直链缓存、网络解析合并、账号失效与精确回退。PlayerEngine 保留唯一 Audio、媒体事件、队列和完整播放启动 Promise 合并；无双重直链缓存。回退显示实际歌曲元数据，队列保留原引用。
- 修正 duration_ms 到 durationMs 映射；账号有 cookie 仅显示“已配置”，不冒充验证登录；账号并发保存 guard、初始化读取按平台过滤旧结果、成功提交后的缓存失效均保留。
- 后端按 music/http.rs、account.rs、netease.rs、kugou.rs 拆分，music.rs 保持七个音乐 IPC 包装与请求取消；未修改 V1–V8、业务库或 release 门禁。
- 本地 adapter 目前仅保留旧会话 Blob 播放；V9、原生导入和受控 asset 协议属于待人工确认后的阶段二，尚未实施。
- 新增 11 项 MusicService 测试；保留全部原测试及断言，旧回退夹具改为匹配候选，歌词渲染测试正确等待独立歌词完成。当前 npm test 为 13 文件/72 项，Rust 13 项；npm run build、cargo test --offline --locked、严格 Clippy、cargo build --offline --locked 全通过，MSVC 既有链接器提示仍存在。
- npm run tauri dev 已运行：Vite http://localhost:1420/、debug/workbench-tauri.exe 和“个人工作台”窗口已启动，进程响应正常；保留开发会话供用户人工验收，尚不能把真实账号播放/歌单标记为已人工通过。更详细验收项见 docs/P3_PLAN.md 阶段一实施记录。
- 本轮修改已保存，尚未提交新的 Git commit；不启动阶段二，等待用户阶段一确认。

### 7.2 播放器紧急修复（历史记录，现已获用户最终人工验收确认）

以下为修复时的记录；用户已在本轮恢复 P3 指令中确认真实环境验收通过，待验收描述不再代表当前状态，续接见 7.3。

- 用户报告开发模式下旧歌不停、两曲并发和暂停后自动续播，已批准生命周期修复；先提交阶段一检查点 `0c00889` 再修改。
- 修复已提交为 `9e91ff2`，提交后项目 Git 工作树干净；根目录交接文档位于仓库外，另行保存。
- 确认模块级单例缺少 HMR 清理，重复模块加载留下多个 Audio；原 ended 仅检查 loading，没有歌曲/代际/暂停意图校验。使用模拟 Audio 与源码重复模块执行可复现两音频并发及暂停后收到 ended 再次播放。
- 新增 playerOwner.ts 全局 Symbol 所有权；创建替代引擎前 dispose 旧实例，HMR dispose 清理且不释放更新后的 owner。PlayerEngine 只能通过受控 create 创建；dispose 幂等释放媒体、全部事件、账号/UI 订阅及请求，已销毁实例拒绝旧命令与晚到结果。
- 切歌先递增媒体代际、解绑旧监听、pause、removeAttribute('src')、load，再加载/绑定新曲。每个事件校验歌曲 key、代际、当前媒体地址；旧事件不得驱动 UI 或下一首。
- 用户暂停撤销播放意图和自动续播资格；ended 要求真实自然结束、当前曲/代际和已开始播放，重复结束仅推进一次；保留自然结束 paused=true 与极短音频完成的正常处理。playing 从实际 paused/ended 同步。
- 13 项新增生命周期回归，合计前端 14 文件/85 项全部通过，原 72 项全部保留；Rust 13 项、前端构建、Rust 构建与严格 Clippy通过，MSVC 既有链接器提示仍存在。
- npm run tauri dev 启动验证通过；开发服务器上真实 Edge HTMLAudio + 静音 WAV Blob 三轮切歌/暂停/恢复、自然完成及模块重执行均通过，替换后活跃 Audio=1。这不是 WebView2 真实在线音源听感验收。
- 用户将完整重启终端和开发窗口做最终验收；首次重启清除修复前孤儿实例。阶段二 V9/asset 和阶段三仍不启动。详细记录见 docs/P3_PLAN.md。
- 临时 Edge 配置目录递归清理被自动审批拒绝（blocked by policy，无具体原因），目录 wb-player-smoke-zkgLyR 保留于用户 Temp 下，不影响代码。

### 7.3 P3 阶段一恢复：契约及网易云响应处理补齐

- 用户明确批准四步顺序：统一契约→网易云响应处理→前端兼容/回归→开发模式验收与交接。基于干净提交 `9e91ff2` 实施；改动尚未提交，当前等待用户人工验收本轮阶段一。
- MusicSourceAdapter 新增明确 clearAccount；accountStatus 可带前端 RequestContext。账号读取按平台代际过滤，失败保存不使旧读取失效；保存/清除仍是不可假取消的提交，成功后始终失效 URL 缓存。
- MusicService 扩展搜索/歌词/歌单与播放失败的账号代际检查；旧账号的失败直链不启动新账号回退。UI 提交成功清理旧搜索及网易云歌单；卸载后提交仍生效，当前已缓冲音频继续。
- 后端新增 `music/netease/response.rs` 统一 HTTP/API 状态与必要 DTO 字段校验。正常空搜索、无歌词、空歌单正常返回；账号过期、权限、服务、网络/超时、响应格式、内容不可用分别分类。必要歌曲 ID 不再默认 0，支持旧/现代歌曲字段。
- 保留既有 IPC、endpoint、共享 Client 和取消机制；兼容 String 错误使用 `[kind] 文案`，前端解析后只显示文案，新增 service/invalid_response 分类。账号播放明确不可用时保留公共 outer 回退，其余错误不静默吞掉；拒绝假音频错误页并保留 HTTPS 转换。
- playerOwner/HMR/媒体代际/暂停意图/唯一 Audio 保持；player.ts 仅让取消的歌词请求不显示失败。未改 V1–V8、业务事务、发布门禁，也未增加 V9、dialog、asset 或本地持久化 UI。
- 原 85 项前端、13 项 Rust 测试及断言全部保留。新增前端 20 项（MusicService 15、UI 5），Rust 10 项（响应解析边界 9、真实本地 HTTP 状态/损坏 JSON/空结果 1）；当前前端 14 文件/105 项、Rust 23 项。
- 完整执行 npm test、npm run build；Cargo 按 test --offline --locked → clippy --offline --locked --all-targets -- -D warnings → build --offline --locked 顺序，全部通过。Rust build/test 仍有既有 MSVC linker_messages 提示。
- 已执行 npm run tauri dev，Vite http://localhost:1420/ 与 target/debug/workbench-tauri.exe 正常启动；保留开发窗口供用户验收。启动/进程响应不等于真实账号在线听感或原生亮暗视觉已验证；未生成新安装包。
- 人工重点：网易云搜索/播放/歌词与元数据、空搜索/无歌词、账号保存/清除/我的歌单、失败输入保留、同曲重复点击、暂停恢复、切页/关闭、亮暗主题。用户确认本轮阶段一后才能进入阶段二；阶段三仍需阶段二确认。

### 7.4 账号保存有效性修复（2026-10-08，待人工复验）

- 根因：原 set_music_cookie 仅判断原子文件写入成功，未验证候选账号；前端虽 await，但把后端无条件成功当成有效账号。先前失败输入测试只模拟文件写入拒绝，未覆盖真实凭证验证。
- set_music_cookie 保留名称和参数，改为 async；account.rs 区分平台、检查格式/关键 Token，网易云完整 Cookie 与裸 MUSIC_U（含尾部 =）规范化后调用既有轻量账号接口。使用候选凭证，不先覆盖/读取旧凭证发请求；验证含 JSON body 的总预算 5 秒，账号/网络/超时/服务/格式错误各自分类且不泄露凭证或响应原文。
- 验证成功后才 Mutex 保护读改写并同目录原子替换 music.cookie；网络等待不持有写入锁。验证失败逐字节保留旧文件和缓存，损坏配置不覆盖。清除不需要网络；已有配置不会被自动删除。
- 现有酷狗适配器没有可靠账号验证实现；新非空 Cookie 保存明确拒绝，即使格式正确也不假称登录有效。乱码返回 Cookie 无效，格式成立但无法验证返回 unsupported；清除旧酷狗配置仍可用。read_cookie 不再把酷狗裸字符串补成网易云 MUSIC_U。
- MusicService 的空白 save 明确拒绝，clear 是独立操作，避免空白保存意外清除旧账号。成功提交后的账号代际/URL 失效及卸载语义保持。
- MusicPlayer 分开两平台输入；验证期间保留输入、禁用字段与提交按钮、显示验证中，失败保持表单和输入及旧账号状态，成功才清空当前平台字段。失败同时显示 role=alert 与全局 Toast；Toast 挂载 document.body，z-index 400 高于播放器 300，亮暗主题可见。
- 保留本轮前的 105 项前端/23 项 Rust（含原始 85/13）及断言，新增前端 10 项与 Rust 8 项。前端 14 文件/115 项、Rust 31 项通过；npm run build、Cargo 顺序 test/clippy/build（offline/locked、严格 Clippy）均通过；MSVC 既有 linker_messages 提示仍存在。
- Rust 使用临时文件及真实本地 TCP HTTP 服务覆盖乱码、缺 Token、失效账号、401、503、损坏 JSON、响应超时与验证成功，断言失败旧文件不变。前端覆盖两平台失败/超时/服务错误输入保留、Toast、等待/重复提交、两平台输入隔离、空保存与亮暗层级。
- npm run tauri dev 已启动，窗口与 Vite 1420 保持运行。computer-use 尝试原生测试时持续检测到用户窗口输入，已停止自动操作，未声称原生账号表单测试通过。真实账号、在线保存成功及原生视觉/失败复现待用户人工复验；未生成安装包，修改未提交，阶段二/三未开始。

### 7.5 阶段二第一步：V9 与 library.rs 扫描骨架（2026-10-08）

- 用户确认阶段一人工验收通过（网易云保存正常、酷狗降级符合预期）。实施前工作区干净，最新提交 af96d6b；本轮按用户明确范围先完成 V9 和扫描骨架，等待这一步人工验收。
- migrations.rs 追加 V9 add_music_library，目录/曲目/映射三表、唯一路径、复合映射主键与外键级联、availability/布尔/非负大小时长约束；保留 V1–V8 原 SQL、描述及顺序。
- library.rs 注册只读 library_scan_folder 与 library_cancel_scan。scan.rs 后台枚举 mp3/flac/wav/m4a/ogg/aac/opus 候选，支持递归开关、中文空格/大小写扩展名、OS 最终路径去重、文件大小/mtime、排序、进度和资源上限；不跟随子链接/junction/reparse point。
- 候选标题目前取文件名，metadata_pending=true；结果 persisted=false。这一步不分配 UUID、不写三表、不标记 missing、不生成播放 URL、不授予 asset；扩展名筛选不保证文件内容有效或可解码。完整音频标签和正式单事务导入在后续完成。
- tasks.rs 按窗口/requestId 管理提前/活动取消、重复 ID、worker 清理和完成竞态。取消协作检查，不宣称中断正在阻塞的 OS 调用。进度事件 library_scan_progress payload 为 request_id/progress；后续 UI 须监听清理和迟到结果过滤。原网络 Requests 和播放器实现未改动。
- 保留全部前端 115/Rust 31 项，新增 Rust 17（迁移 4、扫描 8、任务 5）；115/48 全通过，npm run build、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked 全通过。既有 MSVC linker_messages 提示仍存在；两个 lockfiles/依赖未更改。
- npm run tauri dev 已启动并保持运行：Vite 1420、debug/workbench-tauri.exe、个人工作台窗口响应正常。只读检查实际应用数据库的 _sqlx_migrations 和 sqlite_master，确认 V9 success=1、三张曲库表存在，未输出业务记录。原生 UI 回归待用户人工验收，本步没有新增曲库管理入口。
- tauri.conf.json/capabilities/Cargo features 不变；受控 asset 撤销及再次导入的授权、Range/seek、完整导入与 UI 在后续按批准方案实现。未提交本轮改动、未生成安装包。详细 IPC/限制见 workbench-tauri/docs/P3_PLAN.md 阶段二第一步。

### 7.6 阶段二核心：原子持久化、本地播放与 UI（2026-10-08，待用户人工验收）

- 用户要求继续阶段二剩余核心，并明确授权本次接入管理 UI/播放器。以前“正式导入/asset/UI 未实施”及阶段三 UI 待授权的记载属于历史，本轮范围以本节和 docs/P3_PLAN.md 最新状态为准。
- 在 V9 三表和 SQL 插件 pool 上实现正式导入：后台扫描+Lofty 标签/时长解析暂存，提交前复核 stat/路径，一个真实 SQLite transaction 合并目录/曲目/映射及缺失状态。path_key 去重/UPSERT 保留 UUID 和 added_at，重叠目录共享曲目；异常或提交前取消整批回滚，提交临界区拒绝假取消。原只读预览 IPC 保留。
- 本地管理 UI 提供原生选择文件夹、递归选项、进度/取消、重新扫描、移除目录/曲目、搜索和分页。先订阅进度再发起导入，等待 persisted=true 后刷新/提示，失败保留列表，读取代际阻止旧列表覆盖，busy guard 和清理机制保持。移除目录保留曲目，任何管理操作均不删除音频文件。
- 开启 protocol-asset，静态 scope 为空，只有登记条目经 resolve 校验后动态授权单文件。asset handler 要求窗口授权表和核心 scope 同时允许，支持 Range/seek，并在移除曲目后撤销运行时授权；同路径重导入可重新授权，不使用 forbid_file。原生测试发现 convert_file_src 简化 Windows 路径导致 403，已加入精确表示兼容及回归测试。
- 同名 .lrc/.LRC 关联 lyric_path，通过受限歌词 IPC 读取，支持 UTF-8/BOM、UTF-16 BOM 和 GBK。无歌词/空文件优雅显示，超过 1 MiB 或非法路径失败，歌词迟到结果过滤保持。播放器仍唯一 Audio，HMR 所有权、播放代际、暂停不续播保持；本地/网易云/酷狗各自队列，UI 标签对应队列和清空目标，当前歌曲有音源标记。
- 保留旧 **115 项前端/48 项 Rust**；新增 14/18，现为 **15 文件/129 项前端、66 项 Rust**。完整 npm test/build 与 Cargo 顺序 offline/locked test、严格 Clippy、build 全通过；既有 MSVC linker_messages 提示仍存在。新增真实事务失败/取消后回滚、去重/更新/目录重叠/失联恢复、磁盘关闭重开、受限 asset Range/撤销、歌词与前端 UI/队列回归。
- scripts/library-dev-smoke.mjs 在真实 tauri dev WebView2 中用独有临时 WAV/LRC 测试文件验证导入、重复 UUID、失败/提前取消保持原库、中文空格路径播放/seek/Range、歌词高亮/无歌词、单 Audio 暂停恢复、标签队列/分侧清空及删除撤销/同路径重授权。只清理自身文件/数据库条目，不修改账号配置；真实听感、原生目录选择和更多音频格式由用户人工验收。
- 检测到用户正在开发窗口播放音乐后停止界面自动操作，保留当前 npm run tauri dev；临时 localhost CDP 参数仅用于开发进程，不写入项目配置。未生成安装包或提交本轮改动；未添加目录监听、路径迁移、自建本地歌单。详细实施与验收入口见 workbench-tauri/docs/P3_PLAN.md 最新节。

### 7.7 本地歌词：导入后新增 LRC 与无中断刷新（2026-10-08）

- 用户确认 LRC 在导入之后生成，并批准方案。基于干净提交 0e03d03：原 library_lyric 对 NULL 直接返回 none；前端与 IPC 已接通，歌词由 Rust 直接读取，asset 配置无需扩大。
- library/lyrics.rs 共用匹配/安全校验：同目录同名 LRC，扩展名/主体 ASCII 大小写不敏感，中文/空格不丢失；保持规范路径/父目录边界，拒绝多候选、错误路径、非普通文件、链接/junction。扫描一遍目录建立索引并在原单事务中写入 lyric_path；读取对 NULL/空白/失效路径即时发现后来新增文件，不在播放过程中写数据库。
- player 增加独立歌词 RequestScope 和 refreshLocalLyrics，重扫/导入 persisted=true 后触发当前本地歌词刷新，失败/取消不触发，面板关闭也能应用提交。等待/失败保留旧歌词，成功替换；媒体与歌词代际共同过滤迟到结果，切歌/停止/dispose 取消。刷新不改 Audio/src/进度、队列或暂停意图。
- 保留全部129/66，新增5/7，当前前端134（15文件）/Rust73，npm test/build、Cargo offline/locked test、严格 Clippy/build全通过；MSVC既有链接提示保留。边界覆盖后加LRC、NULL/空白/缺失目录、大小写/中文空格、路径越界、多候选/junction、重扫稳定UUID与删除歌词、刷新等待/失败/迟到/暂停/卸载。
- 原生测试脚本已增加后加LRC/重扫场景，但本轮检测到用户已经在播放器操作，空闲保护中止自动测试。只读原生确认当前local音乐readyState=4、3行歌词/1行高亮且数据库lyric_path仍为空，读取兜底已实际生效；完整重扫/持久化刷新UI由用户人工验收。保留当前tauri dev；临时localhost CDP仅本次进程参数，不写配置，未改用户目录/账号或自动重扫其曲库。
- 实现结束时已被用户提交为20f41f8，最新交接文档未提交，无新增迁移/asset权限或安装包，交接见docs/P3_PLAN.md最新节。用户下一步在本地曲库对应目录点击“重新扫描”，检查LRC路径更新、歌词高亮以及播放/暂停/seek保持。

### 7.8 P3 阶段二最终成果与在线歌词补充（2026-10-08）

- 用户确认核心播放/seek/队列和本地歌词已通。阶段二完成 V9 三表、后台元数据扫描、单事务合并/去重/回滚、持久化管理 UI、受控 asset 播放/seek、音源队列隔离及后加 LRC/重扫歌词刷新；保留单 Audio、HMR 所有权、播放代际、暂停不续播。原 7.5–7.7 的待验收描述为历史。
- MusicService 先读取本地 LRC；明确缺失时才以标题搜索网易云，结合歌手和时长选择唯一候选（时长容差 max(3秒,2%)）。不匹配或歧义仍显示暂无歌词，不改变本地 TrackRef/音频/队列。权限、超时、账号等错误保留原分类与歌词错误提示；取消和账号代际过滤迟到结果。
- 新增 lyricCache.ts：正向歌词以 wb_local_lyric_cache_v1 保存可重建缓存，按曲目及元数据区分，7天有效、最多64项、单项128000字符、总序列化1000000字符；正常空结果仅内存缓存60秒，失败不缓存。存储损坏/配额限制不阻塞歌词。本地后加LRC优先，成功网易云账号保存/清除使旧缓存失效；V9业务数据和asset权限不变。
- 新增8项前端边界回归，保留原134/73：当前 **16文件/142项前端、73项Rust**。npm test/build、Cargo offline/locked 顺序 test/严格Clippy/build 全通过，既有MSVC链接器提示仍存在。
- npm run tauri dev 已重新启动并保留。真实WebView2只读请求取得一首本地曲目的网易云歌词（85行），验证缓存写入和新服务实例读取一致；未修改曲库或操作用户队列。新增在线补充的UI人工复验仍由用户完成，没有新安装包。
- 未发现wb-library-native-/core-/scan-临时目录残留；3个测试临时文件（wb-library-capture.mjs、wb-library-light.png、wb-library-dark.png）删除被自动安全策略拒绝，仍留在系统TEMP。项目测试与用户数据未删除。根目录及项目AGENTS.md、docs/P3_PLAN.md已更新；本轮在线歌词及交接改动尚未提交。

### 7.9 在线歌词：Good Things诊断与可重试匹配（2026-10-08）

- 本地Good Things/NINE PERCENT元数据完整、299389ms、无LRC。真实网易云搜索HTTP200/code200，325个总候选、首30项中正确ID2106744532/299349ms；歌词code200/4098字符/134个时间标记。修改前当前播放器也已显示并缓存该歌词，先前失败未复现；不断言历史失败来自403/签名/缓存错误。
- 补Rust debug搜索关键词/HTTP/原始响应println及歌词ID/code/字符日志，账号响应与Cookie/请求头不打印；前端开发控制台显示候选/匹配及缓存实际persisted/memory/skipped状态。原User-Agent/Referer/配置Cookie传递完整，未更换endpoint或绕过服务权限。
- 标题查询无匹配/无歌词时，再用标题＋歌手、去标点/描述括号标题（最多3个去重关键词），仍校验已知歌手/时长/唯一结果；版本/Live/翻唱等括号信息保留。同一候选不重复读取。新增重新加载歌词按钮，主动绕过正向/空缓存；加载提示及暂无匹配文案区分等待与缺失，保持原位歌词刷新和单Audio/暂停/seek/队列契约。
- 原142/73全部保留，新增5项前端/1项Rust，当前16文件/147项前端、74项Rust；npm test/build、Cargo offline/locked test/严格Clippy/build全通过，既有MSVC提示保留。新后端原生日志与force歌词请求再次成功，npm run tauri dev重新启动保留，UI原生人工复验待用户完成；未提交/打包。此前临时文件清理受阻记录保持。


### 7.10 网易云诊断、歌词降级与搜索/HMR 队列稳定性（2026-10-09，已验收；收尾见7.11）

- 用户批准后先提交工作区检查点 `82babb3`；仓库外 PROJECT_SUMMARY.md 和根 AGENTS.md 已备份到 `workbench-tauri/.git/codex-checkpoints/20261009-music-stability/`。本轮修复尚未提交，不生成安装包。
- 修改前真实请求：保存的网易云凭证已通过账号接口验证；选中 Live 版本实际 ID 3398250080（郁可唯/穆祉丞），直链 HTTP200、顶层 code200、歌曲 code404、url=null，降低码率或 GET/POST 均未改变。历史歌词 code405 未复现；不能把业务码当作 HTTP405，也不能承诺无 VIP 标签必可播放。
- 搜索/歌词/直链增加仅 debug 启用的关联编号日志：请求方法、URL、参数、有效 User-Agent/Referer 和脱敏 Header，响应 HTTP 状态、最终 URL 和原始 JSON；在响应分类前打印失败体。Cookie、Authorization、CSRF 值脱敏，不记录账号接口响应；outer 音频只记录响应元数据，不读取/输出完整音频。共享 Client、超时、搜索 POST 与歌词 GET 保持，未改变代理设置。
- 直链默认 br=128000，继续传递已保存 Cookie；401/301/302 为账号失效，405/429 为 upstream_rejected，空音频与歌曲404分别解释。仅明确无资源时保留原 public outer 回退，回退失败仍保留原始空地址/版本缺失原因，空地址不会进入播放器或 URL 缓存。
- 仅本地无 LRC 后的在线匹配将服务拒绝/权限/不可用降级为“暂无匹配歌词”，附友好提示并对后台匹配冷却60秒。手动按钮保留，绕过正向/空结果缓存但不绕过服务冷却；冷却期间仍先读本地 LRC。后台最多一个有效匹配任务，主搜索/在线歌词/播放请求独立；网络/超时/账号/格式/本地读取错误保留分类，失败/取消不缓存。成功网易云账号提交清理冷却，旧账号结果不得安装新冷却。刷新降级保留原歌词，不改 Audio、seek、暂停或队列。
- 网易云/酷狗分别保留搜索词、上次结果和错误，切标签/关开面板只取消在途请求，不清空已有结果；真实搜索失败显示错误并标明保留的上次关键词。成功账号提交仅清理对应平台搜索状态。HMR 通过全局 Symbol 交接纯队列数组、各源索引和当前源；旧 Audio/监听/请求仍销毁，新 Audio 暂停且无 src，必须用户点击才播放。仅 HMR 会话保留，不包含跨应用重启持久化或播放意图。
- 保留147/74基线，新增前端8/Rust4，当前前端16文件/155项、Rust78项；npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked 全通过。既有 MSVC linker_messages 提示保留。覆盖405降级/冷却/手动重试、本地优先、独立主搜索、并发取消/账号旧拒绝、切标签/开关面板/失败结果保留、HMR三源队列及单 Audio/不续播、码率/凭证传递、日志脱敏与服务错误分类。
- npm run tauri dev 已启动并保留。真实 WebView2 临时 WAV/LRC 验证导入/去重、失败与取消保持原库、asset Range/seek、本地歌词高亮、后加 LRC/UI重扫原位刷新、单 Audio 暂停恢复、队列标签/分侧清空、撤销/重新授权全部通过；只清理自建临时文件及索引。烟测无歌词断言等待在线匹配完成，避免把加载中误判为失败。
- 新后端实测搜索 Good Things 返回30条、歌词4098字符，日志确认 POST/GET、Cookie脱敏、br128000；指定Live曲目仍返回404/null并显示明确原因。随后用户开始操作播放器，只读确认在线队列30项、readyState=4、正在播放、70行歌词且无媒体错误；不再触发原生HMR或操作用户队列。HMR由单元回归验证，完整原生HMR场景因使用中保护跳过；听感和UI复验由用户完成。临时 localhost CDP 参数仅本次进程使用，未写入配置。V9、asset scope、账号文件保持原边界。


### 7.11 P3 阶段二：已完成并验收通过（2026-10-09）

- 用户明确确认“人工验收完全通过”：本地曲库/播放/seek/LRC、在线歌词匹配、不可播歌曲降级、音源队列与主搜索均已验收。阶段二正式关闭；此前“待复验/未授权/未提交”等描述是当时的历史状态，不应继续作为阻塞条件。
- 验收实现已由用户提交为 `80cda46`。本轮仅做日志和交接收尾：移除前端候选列表/缓存命中等临时console.debug；后端仍仅debug保留关联请求编号、方法/URL、脱敏Header、HTTP状态、最终域名及响应摘要（顶层code/歌曲code/地址是否存在/结果数量/歌词字符数），不再输出完整响应体、请求表单、歌词全文或签名音频地址。账号响应和凭证值仍不记录，release不启用此诊断模块。
- 保留可复用的 `scripts/library-dev-smoke.mjs` 和全部测试；该脚本不是临时残留，临时WAV/LRC目录和索引由其finally按自身路径/ID清理。本次检查未发现wb-library-native-/core-/scan-测试目录残留。系统TEMP的wb-library-capture.mjs、wb-library-light.png、wb-library-dark.png仍存在；本次按用户清理指令尝试精确删除时，再次被自动安全审批以“blocked by policy”拒绝，未换工具绕过。需用户自行处理这三个旧文件，项目测试、账号、数据库和检查点均保留。
- 收尾验证：原155项前端/78项Rust全部保留，新增1项响应日志摘要回归，最新前端16文件/155项、Rust79项；npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked全部通过，既有MSVC linker_messages提示保留。npm run tauri dev继续运行，应用进程响应正常。本轮收尾未提交、未生成安装包。

开发参考（后续更改必须保留）：

1. 网易云HTTP状态、顶层JSON code和data内歌曲code是三个层级。HTTP200/顶层200/歌曲404/url=null表示该版本未提供音频，不能当作成功、自动判定Cookie失效或保证无VIP标签可播。128000是标准音质请求，并不能解除服务端资源限制；仅明确无资源才尝试outer回退，失败保留原始原因，不缓存空URL。
2. 歌词服务拒绝与真实无歌词不同：本地LRC每次优先，只有明确none才在线匹配；远端405/429、权限或不可用对本地补充友好降级，后台冷却60秒、限制并发，保留手动重载且不绕过冷却。正常空结果缓存与服务冷却分别管理，网络/账号/格式/本地读取异常仍明确显示；取消和旧账号结果不写缓存或冷却，不牵连主搜索与音频。
3. 后加LRC不能只依赖旧数据库lyric_path。扫描和读取共用同目录同名匹配，兼容ASCII大小写和中文空格，拒绝歧义/越界/链接。读取兜底不写库，重扫通过事务更新路径并刷新当前歌词；失败/等待/服务降级保留旧歌词，暂停和seek不变。
4. SQLite插件execute可能使用不同池连接，多步导入必须在Rust复用DbPool::Sqlite的同一transaction内完成；先暂存再合并，提交前取消或失败全部回滚，提交封闭后不能假报取消。重复导入按path_key UPSERT保留UUID，目录重叠由映射表共享曲目。
5. asset仅授权已登记曲目的单文件，并同时核验核心scope及窗口/曲目的可撤销登记。Windows convertFileSrc可能去掉verbatim前缀，比较时只兼容该精确表示；不要开全盘通配，也不要用不可重新allow的forbid_file代替可撤销登记。
6. 搜索状态和播放状态分开维护，切音源不清另一源结果/队列；失败标明上次成功搜索。HMR只移交纯队列和索引，旧Audio/监听/请求须释放，新Audio不自动续播；面板关闭不销毁播放器。后台歌词与主搜索使用独立请求作用域和代际。
7. 排障日志保留状态摘要和脱敏信息，避免常驻打印完整候选、歌词、凭证及签名URL。真实账号网络/原生WebView验证与模拟测试分开记录；测试清理只针对自建临时文件/索引，删除被拒绝时明确报告，不能宣称已经清理。


### 7.12 P4.1 系统托盘与全局媒体键（2026-10-09，待人工验收）

- 用户已确认方案并授权实施；检查点4d06af5，父提交690380b包含P3收尾。按配置→托盘→媒体键→前端桥接→回归测试实施，详见docs/P4_PLAN.md；根PROJECT_SUMMARY.md7.12记录本轮结果。
- Tauri开启tray-icon并保留protocol-asset，桌面tauri-plugin-global-shortcut锁定2.4.0；窗口显式label=main，CSP/asset/V9/构建hook不变，不新增前端快捷键注册权限或npm插件。
- system_integration.rs管理托盘、关闭隐藏、恢复和显式退出；仅托盘就绪时拦截main关闭，退出解除快捷键，失败报告并保留可退出路径。媒体键仅Pressed，冲突逐项可见。
- 托盘/媒体键统一带session/sequence事件，SystemControls只调用既有player.toggle/prev/next。player.sub回传实际状态，session/version过滤迟到；跨StrictMode/HMR串行连接/同步/清理，仅一份桥接监听，不新建/销毁Audio，不改变P3播放/取消/歌词契约。原生菜单和控制发送均在事件循环线程，避免锁等待与乱序。
- 保留155/79，新增16/10，最新前端17文件/171项、Rust89项；完整测试、两端构建、严格Clippy全部通过，既有MSVC链接器提示保留。tauri dev已启动并保留，真实WebView2桥接与静音Blob单Audio加载通过，测试队列/Blob已清理，无数据库/账号写入。
- 原生工具不支持媒体键，关闭按钮自动点击坐标不可用，窗口布局变化后停止自动输入；托盘菜单/关闭隐藏/实体后台媒体键/退出仍待用户人工验收，不得记为通过。临时CDP19223只在本次进程参数，不写配置；可复用scripts/system-dev-smoke.mjs保留。本轮未提交、未生成安装包。


### 7.13 P4.1 普通键盘与焦点修复（2026-10-09，待人工复验）

- 用户批准修复，已先将P4.1实现保存为bb09bdc；根文档另存工作区.codex-checkpoints/p4-keyboard/。当前普通键盘修复尚未提交，未生成安装包。详见docs/P4_PLAN.md最新节、根PROJECT_SUMMARY.md7.13。
- Rust只注册Media*，此前前端无Space/Arrow映射；真实修复前复现聚焦列表按钮Space打开队列、不切换播放，ArrowRight不切歌。不得将全部现象猜测为Rust延迟。
- PlayerKeyboard/usePlayerKeyboard仅在播放器打开时，以window非passive捕获keydown/keyup接管无修饰空格/左右键，先preventDefault/stopPropagation再调用唯一player.toggle/prev/next；keyup只阻断，不重复执行，长按去重，window blur清理。无主动focus/blur，保留焦点和Tab/Enter。
- input含搜索/密码/range、textarea/select、contenteditable、ARIA编辑/滑块/组合框、dialog、Shadow DOM按事件路径与activeElement豁免；保留文本空格/光标/滑块seek、IME与组合快捷键。Media*仍仅Rust路由，不重复绑定，不新建或销毁Audio。
- Symbol唯一键盘owner、幂等清理与HMR模块内owner管理，旧dispose不得删除新owner。关闭面板只释放普通键盘监听，继续播放。保留171/89，新增24前端，最新18文件/195项前端、89项Rust，完整测试/两端构建/严格Clippy通过，既有MSVC提示保留。
- tauri dev运行且修复已通过HMR加载；原生只读确认恰好一份keydown和keyup捕获监听。发现用户45首本地队列正在播放，原生默认行为/HMR输入烟测按空闲保护中止，未操作播放或队列，等待人工复验。可复用scripts/player-keyboard-dev-smoke.mjs已语法检查，需要空队列/无src；CDP19224仅本次进程参数，不写配置，不修改业务DB或账号。


### 7.14 P4.2 本地曲库体验增强（2026-10-09，已实施，待人工验收）

- 用户批准SQLite-only元数据编辑、人工编辑标记、路径/大小/修改时间去重方案，按单曲操作→元数据编辑→播放器同步→去重统计→回归验证实施。检查点dbd90c5（基于13f2b69）；仓库外PROJECT_SUMMARY.md/AGENTS.md备份在工作区.codex-checkpoints/p4-2-20261009/。
- 单曲操作按钮提供“在文件夹中打开”“详情/编辑”“移除曲目”。library_reveal_track仅接收trackId，从数据库读取并复用asset::readable验证最终规范路径和普通可读文件，再调用现有opener定位；不新增任意路径IPC或前端文件权限。动作容器阻断click/doubleClick冒泡，避免误触行播放。移除复用原事务、asset授权撤销和player.removeLocalTrack，不删除硬盘文件。
- V10仅追加music_local_track.metadata_edited（0/1，旧记录默认0），V1–V9 SQL/描述/顺序保持；原迁移断言保留并独立补测V10。library_update_metadata在LibraryState.mutation锁内用真实事务写标题/歌手JSON/专辑及标记，提交后返回完整记录；标题非空、长度/控制字符/歌手数量校验，trim、歌手去空去重、空专辑为NULL。后续重扫保护人工修改的三个字段，继续更新时长、文件属性、可用性、LRC和目录关联。仅写SQLite，不写ID3或其他音频标签。
- 编辑成功才刷新列表/搜索/本地队列及当前显示；即使面板卸载也同步持久播放器。player.updateLocalTrackMetadata只改元数据/歌词作用域，不改唯一Audio、src、seek、媒体代际或暂停/播放意图；映射覆盖迟到的旧播放解析信息，旧歌词请求取消后不得覆盖新结果。在线曲目和会话Blob保持原样，HMR仅移交纯队列且不自动续播。
- LibraryDialog通过portal在播放器上方呈现，聚焦编辑框、Tab循环、Escape取消、关闭恢复原焦点；保存期间禁止重复提交/取消，焦点保留dialog容器。沿用P4.1的dialog/input/textarea/IME豁免，不注册额外播放器键盘监听。
- ImportResult保留root_id/track_count/persisted并增加added_count/updated_count/duplicate_count。同规范路径+大小+毫秒mtime相同计重复，属性变化计更新，新路径计新增；不同路径的相同内容不合并。重复跳过新记录创建，但仍处理目录关联、失联恢复、扫描标签和LRC，保留UUID/added_at；全部统计与合并在同一真实事务内完成，仅提交成功后显示“检测到 X 首重复歌曲，已自动跳过”。取消/失败不弹成功提示。
- 保留195项前端/89项Rust，新增14/8；最新前端19文件/209项、Rust97项。npm test、npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked全部通过；既有MSVC linker_messages保留。未新增Cargo/npm依赖，tauri.conf.json、capabilities、两个lockfile和受控asset范围保持。
- npm run tauri dev已启动并保留。scripts/library-experience-dev-smoke.mjs真实WebView2验证临时中文/空格路径WAV/LRC、SQLite编辑/多歌手、重扫保留、重复弹窗、真实CDP Space/左右键输入、单Audio/seek/暂停、亮暗主题样式及移除保留文件全部通过；只清理自身数据库条目/目录和临时文件，无wb-library-experience-*残留，账号和原有曲目未改。localhost CDP19225仅本次进程参数，不写项目配置。Explorer实际选中文件、用户曲目操作和视觉/听感最终验收留给用户。本轮实现未提交、未生成安装包。

人工验收：打开播放器→本地曲库，编辑一首歌的三个字段并重新扫描/重启确认保留；播放或暂停后编辑，确认进度/状态稳定；编辑和搜索中输入空格/移动光标不触发播放；重复导入确认提示数量；点击定位确认Explorer选中文件；移除后确认索引/队列消失而硬盘文件保留。不同路径副本允许独立登记。


### 7.15 P4.2 跨路径元数据去重修复（2026-10-09，待人工复验）

- 用户复现复制并改名的MP3跨路径重复入库，授权直接优化；修复前检查点3c266cf保存全部初版P4.2，仓库外文档备份在工作区.codex-checkpoints/p4-2-dedup-20261009/。初版“不同路径副本允许独立登记”仅为历史规则，本节优先。
- 新增library/dedup.rs，真实导入事务内预建已有曲目特征索引，并加入本批已成功新增的曲目。仅新路径检查标题、歌手集合、精确毫秒时长、专辑完全一致；歌手trim/去空/排序去重，标题/专辑trim且区分大小写，空专辑视为同类。缺少标题、有效歌手或正时长不猜测跨路径重复，沿用路径判断；专辑不同或时长不同（含1ms）允许共存。
- 同目录改名、不同目录导入以及同批首次导入均去重；先为本次扫描中已登记的原路径建立特征，避免“(1)”排序在原文件前时占用原记录。人工修改过元数据时同时利用本次原文件扫描标签识别副本，不覆盖人工编辑。其他目录的候选原记录需仍指向规范可读文件；失联原文件不阻止其唯一存活副本导入。
- 命中副本只增加duplicate_count并继续进度/取消检查，不创建曲目、目录映射或asset授权，不改原曲目UUID/路径/人工字段，不删除硬盘文件。旧路径仍按原流程更新状态、LRC和关联。已有重复数据库记录不自动清理；复测先“从曲库移除”旧副本记录，再扫描其现有文件。
- 沿用提交成功后“检测到 X 首重复歌曲，已自动跳过”的弹窗；失败/取消保留原数据库且不显示成功。统计仍包含同路径未变的已登记项，因此重扫数量可包含原曲目和副本。
- 保留209/97，新增1项前端和5项Rust回归，最新前端19文件/210项、Rust102项；完整npm test/build、Cargo offline/locked顺序test、严格Clippy、build均通过，保留既有MSVC linker_messages。无新依赖、迁移或权限变化，播放器和ID3写入策略保持。
- npm run tauri dev原窗口经后端热编译已加载修复并保留。scripts/library-dedup-dev-smoke.mjs真实WebView2使用自建带RIFF标签的WAV验证改名副本跳过、原UUID稳定、不同专辑/时长共存及重扫成功弹窗；临时数据库条目和wb-library-dedup-*目录全部清理，原有曲库/账号未改。MP3复制实际听感/UI由用户复验；本轮修复未提交、未打包。


### 7.16 P4.3 专辑封面与 Windows SMTC（2026-10-09，已实施，待人工验收）

- 用户已确认P4.1/P4.2验收通过，并批准P4.3；检查点82bb611（基于509e094），根文档备份在.codex-checkpoints/p4-3-20261009/。本轮实现尚未提交、未打包，完整设计/踩坑/验收见workbench-tauri/docs/P4_PLAN.md最新节。
- V11追加cover_key/cover_source/cover_edited，独立于metadata_edited；旧记录需重新扫描提取封面。Lofty提取内嵌正面优先，再同名/cover/folder JPEG/PNG；10MiB/1600万像素/最长512px，坏图警告与默认黑胶降级。UUID图片由应用管理，先原子文件暂存再真实事务提交引用，失败/取消清理新图，人工封面重扫保留；去重规则保持P4.2。
- 编辑弹窗Rust chooser+窗口/曲目绑定临时token，取消/卸载清理，保存与标签同事务。独立封面RequestScope/代际和异步decode/淡入，封面不阻塞音频；单Audio/HMR/seek/暂停/队列/歌词边界保持。受控asset单文件授权增加资源种类及image/png，不扩大scope/CSP/capabilities。
- image0.25.10仅JPEG/PNG，Windows绑定0.62.2与Tauri HWND一致。原生SMTC扩展现有session/version桥，文字先更新、封面后台按Rust本地文件更新；成功后Media*只走SMTC，失败保留全局快捷键回退，Play/Pause幂等。旧封面任务取消/版本过滤和缓存清理；无新增npm依赖。
- 保留210/102，新增11/14，最新前端20文件/221项、Rust116项；完整npm test/build及Cargo offline/locked顺序test/严格Clippy/build全通过，既有MSVC链接器提示保留。
- tauri dev保留。自建临时WAV/PNG真实WebView2烟测通过512px受控图片、无图、播放readyState4、seek/暂停和重扫刷新；Windows只读确认SMTC标题/状态。检测用户播放后停止界面自动操作并仅清理自身测试数据，保留用户播放。系统缩略图视觉/实体媒体键/手动chooser/亮暗主题人工验收待完成；CDP19226仅本次进程参数、不写配置。


### 7.17 P4.4 布局第一步与全屏视觉修复（2026-10-09，待人工验收）

- P4.3已由用户确认验收并提交0e49a39；此前待验收描述为历史。P4.4用户批准四步顺序，但每一步需完整检查、tauri dev人工验收后再进入下一步。本轮仅第一步，V12/歌词增强、歌单/M3U与黑胶/唱针/骨架屏后续步骤尚未实施。
- 第一轮前检查点3c0cfb3；用户报告全屏歌词偏移/裁切及播放条通栏，按“先分析、确认后修改”保存当前布局检查点1d266ca后修复。根文档备份在.codex-checkpoints/p4-4-step1-20261009/。本轮修复尚未提交、未打包。
- 严格保留六入口及顺序：工作台、常用应用、应用、Agent、设置、音乐播放器。工作台子项原顺序、常用收藏、应用分类→具体应用三级关系保持；80px主轨/200px辅助轨，各组和分类展开状态独立，窄窗口优先收起辅助轨。保留铅笔、新增/修改/收藏/删除，补充上下排序并持久化同一应用列表，编辑保留star标记。
- 新styles/ui.css在App.css后导入，统一深海蓝玻璃/24px侧栏、抽屉和弹窗；MusicDrawer单一queue/playlists状态互斥，Escape/关闭恢复触发焦点，关闭/切换取消歌单请求。当前“我的歌单”仍为既有网易云歌单，本地歌单待后续实现。
- 全屏播放器portal覆盖整个窗口，不重复扣侧栏宽度；内容最大1440px，唱片/歌词用minmax网格，歌词最大720px、居中、左右24–32px安全空间、长句换行且行不压缩，高亮放大不横向裁切。抽屉展开才预留实际响应式宽度。MusicLyrics的解析/滚动/点击seek/高亮选择逻辑保持。
- 用户追加“把全屏胶囊的改变运用到全局”：普通/全屏底部控制栏和收起后的全局播放岛共用760px最大宽度、999px胶囊圆角、40px底部留白、玻璃高光/阴影；侧栏/抽屉保持24px。ResizeObserver测量控制栏真实高度，抽屉底部按高度+40px+12px避让；全局播放岛内容避让为实际高度+40px+16px。不要再用通栏24px规则覆盖胶囊。
- 保留全部221/116，新增10项前端布局/层级/编辑排序/互斥/迟到歌单/测量/全屏/单Audio回归，当前前端21文件/231项、Rust116项。完整npm test（maxWorkers=4）、npm run build及Cargo offline/locked顺序test/严格Clippy/build通过，既有MSVC链接器提示保留。
- scripts/layout-browser-smoke.mjs使用独立Edge和加载前模拟IPC，不访问用户数据库/账号；真实HTMLAudio验证暂停seek/重开同一Audio，亮暗400–1920px、正常/全屏/全局胶囊几何、长中文/连续英文高亮换行边界与抽屉避让。先复现960px通栏928px/底距16px、歌词左对齐/横向溢出，再验证修复。不是原生账户端到端验收。
- npm run tauri dev保留；此前开发进程已退出，本次重启使用独立WEBVIEW2_USER_DATA_FOLDER及临时CDP19227环境变量，未写项目配置。只读发现用户47首local队列，停止原生界面自动操作，保留队列与播放。scripts/layout-dev-smoke.mjs read只读可用，verify需完全空闲。本轮修复最终视觉由用户人工验收，未经确认不推进第二步。


### 7.18 P4.4 胶囊玻璃材质续修（2026-10-09）

- 用户要求继续恢复参考图的原玻璃质感与高斯阴影；本轮只调整CSS材质。移除胶囊82%不透明蓝色渐变，普通/全屏/全局胶囊均恢复rgba(255,255,255,.07)、blur(30px) saturate(180%)、16%白色边框、25%内侧高光与0 18px 50px rgba(0,0,0,.5)柔和外阴影；播放按钮恢复柔白暖色光晕。亮主题全局胶囊采用深色文字/轨道，保持清透背景上的可读性；reduce-transparency偏好保持。
- 760px最大宽度、999px圆角、居中/40px底距、抽屉/播放岛测量避让与全屏长句修复保持。未修改播放引擎、歌词逻辑、数据库、IPC、依赖或权限；仍处第一步人工验收，不能进入V12/歌词增强或歌单/M3U。
- 本轮npm test（231）及npm run build通过；浏览器验证增加三种胶囊实际透明底/无渐变、30px模糊、内高光/50px阴影及亮暗全局文字检查，沿用长句/抽屉/单Audio回归。独立Vite验证可通过WB_LAYOUT_URL指定端口1421，IPC模拟，不操作用户数据；原生开发窗口开关不影响此验证服务。
- 修改前CSS和烟测脚本已备份到.codex-checkpoints/p4-4-step1-20261009/ui-before-glass-restore.css与layout-before-glass-restore.mjs；上一轮完整Rust116/严格Clippy/build通过，本轮后端未变化。最终材质由用户在tauri dev人工验收，不将截图相似度宣称完全一致。



### 7.19 P4.4 第二步：V12 与歌词体验（2026-10-09，待人工验收）

- 用户确认将退出全屏按钮移到左上角后继续其他任务；第一步已验收并保存检查点d4d8def。本轮仅实施已批准第二步；第三步本地歌单/M3U、第四步黑胶/唱针/封面骨架屏仍待逐步推进。第一步历史“不能进入第二步”限制已被本次授权取代。
- V12追加playlists、playlist_tracks、music_lyric_cache、music_lyric_overrides，V1–V11 SQL不变。歌单项保留快照和本地路径，删除曲库记录SET NULL、删除歌单CASCADE；仅建表，尚无本地歌单操作界面。迁移前已用sqlite3.backup生成一致性备份并确认integrity_check=ok：工作区.codex-checkpoints/p4-4-step1-20261009/workbench-before-v12.db；不可将旧数据库直接覆盖运行中数据库。
- 歌词优先级为手动绑定→本地同名LRC/原音源→SQLite自动缓存→网易云唯一候选。网易云原歌词明确none才按歌名+歌手补充搜索；继续校验歌手、版本、时长及歧义，网络/权限/读取错误保持分类。酷狗跨源播放的人工绑定保存到原请求TrackRef，刷新使用已解析音源，不改变音频身份。
- 自动缓存7天、64项、单项128000字符、正文总量1000000字符；SQLite写入与淘汰在真实单事务中完成。账号成功提交清理自动缓存并递增数据库代际，旧账号结果不能重新写入；清理失败保留wb_lyric_cache_reset_pending，后续缓存读取前重试。手动绑定不随账号重置删除；空结果/错误不持久化。旧wb_local_lyric_cache_v1逐曲验证迁移，原到期时间保持，SQLite确认写入成功后才移除旧条目。
- 在线/本地共用“重新加载歌词”和“匹配 / 导入歌词”。手动搜索→候选预览→明确使用，原生Rust对话框读取UTF-8/BOM、UTF-16 BOM、GBK普通LRC（1MiB/128000字符上限），预览后才提交；恢复自动匹配仅删除目标绑定。失败保留原歌词/预览，保存期间切歌或关闭面板不能刷新新歌；显式提交不能假取消。不新增通用文件权限或任意路径读取IPC。
- LRC过滤空字符串和纯.../…占位，正文省略号保留，间奏沿用前句高亮。稳定字号+transform/透明度过渡避免排版跳动；容器scrollTop用360ms动画，手动滚动暂停2.5秒后恢复，切行/切歌/卸载取消旧动画，窗口变化重新定位，尊重reduced-motion。不使用scrollIntoView，不修改唯一Audio/src/seek/队列/暂停意图/HMR所有权。
- 用户追加去掉进入播放器后的最右侧滚动条：播放器可见时用CSS :has锁定html/body外层滚动，舞台隐藏滚动条但保留窄窗口内部滚动；收起播放器自动恢复页面滚动，歌词/队列/曲库内部滚动保持。浏览器验收增加实际computed style和关闭恢复断言，未改播放逻辑。
- 保留原231/116（含221/116），新增17项前端、9项Rust，当前23文件/248项前端、125项Rust。npm test -- --maxWorkers=4、npm run build、Cargo offline/locked完整test/严格Clippy/build通过，既有MSVC linker_messages保留。旧V11版本断言定位第11项以允许追加V12，旧业务/迁移断言保持。未新增依赖、修改lockfiles或扩大asset/capabilities。
- scripts/layout-browser-smoke.mjs增加退出全屏左上角检查，亮暗400–1920px、歌词长句、玻璃胶囊、抽屉避让和单Audio浏览器验证通过。scripts/lyrics-dev-smoke.mjs在真实tauri dev WebView验证实际V12/FK、缓存、绑定、恢复、非法输入保留及旧代际拒绝，仅创建/清理UUID测试行，不改变播放/队列/账号/曲库。只读发现47首local队列且正在播放，停止原生界面操作；npm run tauri dev保留，第二步等待用户人工歌词体验验收，再进入第三步。原生LRC文件选择由用户验收，编码/大小边界已有真实文件单元回归。未打包或提交第二步。

### 7.20 P4.4 第三步：侧栏居中、本地歌单与 M3U（待人工验收）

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

### 7.21 P4.4 亮色主题与歌词定位回归修复（2026-10-10，待人工复验）

- 用户报告亮色Agent历史按钮白底浅字、播放器固定深蓝与本地曲库白面板割裂，以及亮暗模式当前歌词滚出视口。本轮暂停第四步视觉功能，只修复回归；修改前第三步保存检查点c6e1b76，根文档备份在.codex-checkpoints/p4-4-theme-lyrics-20261010/。
- 原因：Agent深色玻璃抽屉继承亮主题btn-soft浅底；播放器背景和歌词/按钮色为固定深色模式值，而曲库使用页面主题；歌词offsetTop属于舞台offsetParent却当成滚动容器内部坐标，普通模式行还可能Flex压缩。视频可见当前高亮离开列表；修复前真实浏览器垂直中心偏差约147px。
- Agent抽屉内历史/周报/上传/语音按钮与输入框使用深色玻璃表面的文字和悬停变量，保持原抽屉主题和功能。亮色播放器普通/全屏改白色玻璃基调，文字/歌词高亮用深蓝，搜索、队列、曲库、歌单、账号及portal音乐弹窗/右键菜单同一配色；24px面板圆角、边框和柔影保留，底部胶囊760px/999px/40px及30px高斯玻璃和50px阴影保持。全屏封面背景在亮主题降至12%透明度，避免重新变暗；暗主题曲库也融入原深色玻璃。
- 歌词改用行/容器getBoundingClientRect相对差加自身scrollTop，边界钳制，仅滚歌词容器；所有模式行flex:0 0 auto并允许长句换行。根据实际clientHeight增加上下半视口留白，使首/末句也可居中。ResizeObserver观察歌词容器和当前行，处理曲库/抽屉/工具提示/窗口尺寸及换行变化，卸载取消observer/帧/计时器；切歌清除旧手动浏览等待。保留360ms平滑过渡、用户手动滚动暂停2.5秒、间奏保持前句、点击0秒seek与reduced-motion。
- 保留原257项前端，增加普通/全屏2项真实坐标系和容器尺寸变化回归，现24文件259项全部通过；npm run build通过。既有布局观察器测试改为模拟所有observer回调，本地LRC滚动测试补真实rect/scrollHeight几何，原高度/190px滚动/唯一Audio/seek断言保持。Rust代码、数据库、IPC、队列和player.ts无行为改动；Rust134/严格Clippy/构建为第三步已通过基线，本轮无需重跑后端。
- scripts/layout-browser-smoke.mjs先复现约147px偏移，再增加普通首/中/末句、全屏长中文/连续英文、亮暗400–1920px、抽屉、实际曲库面板及Agent历史可读性验证；当前行中心误差不超过2px。带封面亮色背景和歌单portal亮暗验证通过，截图已查看。此前浏览器测试只断言歌词水平边界，没有发现垂直偏移；本轮补齐该缺口。scripts/layout-dev-smoke.mjs read增加无歌词正文的可见性/中心偏差测量。
- npm run tauri dev此前已退出且无桌面进程，本轮重启并保留当前窗口；临时CDP19227/独立profile只在进程环境。只读确认用户47首本地队列正在播放、当前高亮可见，不自动切页/切歌或修改用户数据；原生视觉/听感仍由用户验收。未打包、回归修复未提交；第三步及本轮修复待验收后再推进第四步。

### 7.22 P4.4 第四步：全屏封面氛围与唱片视觉收尾（2026-10-10，待最终人工验收）

- 用户要求亮色全屏恢复与暗模式相同的封面氛围，并明确授权完成后继续剩余任务；本轮先保存上一轮回归检查点cc00d45，再实施第四步。此前等待第四步授权的描述由本次继续指令取代；P4.4四步功能均已实施，最终原生视觉/听感仍待人工验收。
- 亮主题白色玻璃规则仅作用于普通播放器；全屏亮暗统一封面背景blur(70px)/brightness(.42)/saturate(1.3)、浅色文字和深色玻璃抽屉。此决定取代7.21中亮色全屏白底/12%封面背景；普通模式、曲库及音乐portal弹窗的白色玻璃保持。底部760px/999px胶囊、40px留边、30px玻璃和50px柔影保持。
- AlbumBackdrop使用player.coverUrl，与唱片共享实际封面来源，本地受控asset也参与氛围适配。独立Image.decode后才显示，切换身份立即移除旧背景，迟到结果忽略；无图/坏图回退深海蓝背景。CoverImage明确loading/ready/empty/error，加载期间显示蓝色呼吸渐变与提示，失败/无图显示柔和占位；尊重reduced-motion，解码和动画不等待或重载音频。
- VinylRecord增加同心沟槽、边缘高光、固定反光层与中心轴阴影，唱片/封面旋转，外侧反光和唱针保持独立。SVG唱针播放时1.1秒落针并轻微回弹、暂停时0.7秒抬针；装饰层pointer-events:none，不新增Audio/IPC/定时器。补齐普通唱片容器宽度，避免百分比固有尺寸使唱片缩小。
- 浏览器缩放补查发现旧半视口padding会撑住缩小前的高度，导致歌词视口越过舞台。改用滚动容器内::before/::after占位，保留首末句居中；极窄全屏去除600px固定最小高度。新增实际歌词视口必须位于舞台内的断言；保留rect相对坐标、ResizeObserver、360ms平滑滚动/2.5秒手动浏览及长句换行。
- 保留259/134（含221/116），新增1项背景快速替换/迟到decode/失败降级及Audio/src/seek/暂停/队列保持回归，扩展封面加载/失败断言；当前前端24文件260项、Rust134项全通过。npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过。首次沙箱校验因临时模块ENOENT/路径canonicalize及Tauri OUT_DIR缺失不能完成，使用批准的普通进程重跑通过；既有MSVC linker_messages与增量缓存hardlink复制提示如实保留，未屏蔽警告。
- scripts/layout-browser-smoke.mjs真实Edge隔离模拟IPC验证加载/失败占位、落针/抬针与reduced-motion、唱片尺寸、亮暗400–1920px封面背景、长句/歌词视口边界、抽屉/胶囊/单Audio/seek；scripts/playlists-browser-smoke.mjs亮暗歌单与portal检查通过，截图已查看。npm run tauri dev此前进程退出，本轮确认无应用/1420后重启并保留；只读曾确认用户47首本地队列正在亮色全屏播放、封面ready/唱针engaged、当前歌词可见且中心误差小于1px，随后用户收起并暂停，未自动操作用户界面或播放。
- root/仓库AGENTS、PROJECT_SUMMARY与P4_PLAN已更新，修改前文档备份在.codex-checkpoints/p4-4-step4-20261010/docs-before。临时CDP19227/独立WebView profile仅进程环境，未新增后端行为、数据库迁移、依赖、lockfile或权限。本轮改动未提交，未生成安装包；最终人工检查亮色全屏随封面变化、普通白色玻璃、切歌加载与歌词缩放、暂停/恢复唱针及歌单/M3U原生对话框。

### 7.23 P4.4 亮色中性透明玻璃续修（2026-10-10，待人工验收）

- 用户要求亮色侧栏返回键无底色、全屏退出键无蓝色且更透明、右侧歌单改白色玻璃、全局胶囊和侧栏更通透。本轮前保存第四步检查点dc84804；只修改ui.css与隔离浏览器验证脚本，不改播放器/歌词/队列/导航层级/应用自定义逻辑。
- 参考https://github.com/rdev/liquid-glass-react的低雾度、边缘高光、柔影与内容保持清晰的视觉处理，用现有CSS实现；没有引入组件依赖或宣称具备其SVG折射/弹性效果。亮色双轨侧栏使用中性白色32%→14%玻璃、12px blur/140%饱和度、内侧高光和柔影，标题/图标/分类数量改深色；返回箭头默认及悬停均透明无底色、2px描边，铅笔功能和键盘焦点保留。
- 亮色全屏退出键白色约4.5%底色/8px blur与中性边框，无蓝色填充；播放队列和我的歌单在普通/全屏共用白色82%→62%玻璃、18px blur和深色文字/次级灰字。全屏歌单入口也去蓝底。亮色普通/全屏/全局播放胶囊统一3.5%白色底色、14px blur/140%饱和度及50px高斯柔影；暗模式原有深海蓝、30px播放玻璃保持，24px抽屉/999px胶囊、40px底部间距及抽屉互斥/避让保持。
- 减少透明效果时，新增侧栏/抽屉/全屏退出键使用实色并关闭模糊；只限定亮主题，未把白色覆盖到暗模式或全屏封面氛围。浏览器检查发现:is中的按钮分支提高了歌手文字选择器权重，已拆出歌手规则并核对次级对比度。
- npm test -- --maxWorkers=4保留24文件260项全部通过，最终npm run build与git diff --check通过；Rust代码没有差异，134/严格Clippy为第四步已验证基线，本轮不重复后端全量检查。scripts/layout-browser-smoke.mjs补亮色中性材质、返回键透明/悬停/折叠、全屏退出键、白色队列和低透明设置断言，亮暗400–1920px/歌词几何/抽屉避让/真实单Audio与seek全部通过；scripts/playlists-browser-smoke.mjs补全屏白色我的歌单与减少透明效果验证，亮暗CRUD/右键/M3U预览通过，截图已查看。
- npm run tauri dev已重新启动（此前无应用/1420端口），进程响应正常，保留人工验收。原生只读确认六入口顺序及空闲状态，没有自动切页/播放或改用户数据；视觉和听感最终由用户验收。临时CDP19227/独立WebView profile只在本次进程环境，未新增依赖/lockfile/迁移/权限，未打包。本轮材质续修尚未提交，修改前文档备份在.codex-checkpoints/p4-4-clear-glass-20261010/docs-before。


### 7.24 P4.5 第一步：亮色玻璃材质与侧栏图标（2026-10-10，待人工验收）

- 用户明确授权先保存检查点，再实施亮色玻璃CSS变量和二/三级及自定义应用SVG图标。本步前保存检查点5dcf49b（父提交4021829），工作区根交接文档备份在.codex-checkpoints/p4-5-glass-icons-20261010/。本步不进入歌词拖动、列表封面或自定义背景。
- ui.css建立--glass-bg/blur/saturation/border/inner-highlight/shadow/text/muted/rim变量；亮色侧栏24px、普通/全屏/全局胶囊30px模糊和180%饱和度，较上一轮12/14px不降模糊质量。中性透明背景、内侧高光、多方向边缘反光和柔影分层，masked伪元素pointer-events:none，文字不经过filter。采用CSS材质，不宣称SVG/Shader真实折射；暗模式材质、导航层级、胶囊尺寸/40px间距及抽屉互斥避让保持。
- 复用icons.tsx补影视/音乐/AI等分类和11个内置应用的本地线性SVG；appIcons按内置ID及原名称/目标识别，替换条目和自定义应用使用分类回退，未知分类用apps。常用项复用应用图标并显示小星标；SVG为装饰且不抢键盘焦点，分类展开箭头仍独立。无需图标包/远端favicon，也不修改wb_apps格式和应用编辑/排序/启动逻辑。
- 真实浏览器采样隐藏文字后的合成背景，包含渐变/背景模糊/阴影/透明度，校验文字对比度>=4.5；当前场景最低侧栏6.33、普通胶囊9.16、全屏胶囊6.01、全局胶囊7.16。发现并修复亮色全屏时间半透明及减少透明效果时全局时间继承浅色的问题；低透明偏好关闭模糊/边缘反光，保留可读底色。采样验证不等于任意未来自定义背景的全像素保证，背景功能实施时需追加覆盖。
- 保留全部260/134，新增2项前端图标/自定义回退/名称及常用标记回归，现24文件262项前端、Rust134项全部通过。npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过；既有MSVC linker_messages和增量缓存hardlink复制提示仍保留。最终兼容修正后布局12项和构建通过，未修改TS target或依赖。
- layout-browser-smoke加入合成背景对比度、24/30px模糊、非交互masked边缘、分类/应用SVG及减少透明效果验证，沿用亮暗400–1920px、歌词/抽屉/单真实Audio/src/seek检查；playlists-browser-smoke亮暗歌单/右键/全屏检查通过，截图在检查点visual/并已查看。visual-contrast.mjs使用已捆绑pngjs，不新增package依赖。
- npm run tauri dev已启动并保留，进程响应正常；原生只读确认六入口和空闲状态，未自动改变用户播放/队列/界面。复用原P4.4 WebView profile，临时CDP19227仅进程环境，不写项目配置。未更改Rust/IPC/数据库/播放器所有权/权限/lockfiles，未打包，本步实现未提交；等待人工验收后再获准推进下一步。

### 7.25 P4.5 SVG 液态玻璃独立预览（2026-10-10，待人工验收）

- 检查点07a241e（父提交ac51c1a），根文档备份在.codex-checkpoints/p4-5-svg-preview-20261010/。用户仅批准独立预览，正式侧栏和底部播放胶囊仍待人工验收后接入。
- 本地LiquidGlass组件：backdrop-filter真实背景→blur(3px)/saturate(1)→内联SVG；原生DPR轮廓位移图、静态微扰、128/255中性校正、RGB三通道不同幅度折射/颜色提取/加法重组。中心保持平直，内容与高光独立，#f7ffe0低透明度染色。distortion=3映射胶囊scale90/侧栏57.6，色差1映射通道scale差±2；属于视觉校准，不是Figma内部参数直译。
- 开发模式右下角“液态玻璃预览 DEV”，或?preview=liquid-glass；385×170胶囊、80×440侧栏分别展示基础模糊与液态玻璃。网格/彩色背景/文字条纹同组同步滚动；提供扭曲/色差/模糊/染色、自动移动/暂停、明暗背景、重置。背景动画尊重reduced-motion。正式构建DEV分支消除，不包含预览代码/样式/文案。
- main.tsx稳定App旁加载预览portal，不重挂载播放器；背景body portal临时inert，关闭还原焦点/滚动/原inert状态，清理MutationObserver/ResizeObserver/帧/键盘监听。位移图仅尺寸/DPR变化重建，无逐帧截图、页面复制或第三方依赖。未改Rust/IPC/数据库/播放器/锁文件/权限，正式UI既有模糊参数保持。
- 保留262/134，新增6项有意义前端回归，现25文件268项前端、134项Rust、npm build、cargo offline/locked test/严格Clippy/build通过。保留既有MSVC链接器和hardlink复制提示。浏览器检查实际弯折/RGB分离、同组同步scrollTop、两种尺寸、明暗背景/图标/交互/关闭恢复；tauri dev原生窗口已运行且响应，供用户人工验收。实现未提交、未生成安装包。


### 7.26 P4.5 SVG 玻璃限定接入（2026-10-11，待人工视觉验收）

- 用户确认预览方案后曾要求全部按钮接入，随后明确收回为“只应用于左侧侧边栏和全局胶囊”。最终范围仅.sidebar-shell直属.island-surface、.mp-mask直属.mp-bar及.player-dock；所有按钮、对话框和抽屉保持原样。第三十四节的正式接入等待限制已被本次授权取代，其他P4.5功能不扩展。
- 实施前检查点03aa8ce；根文档及收回范围前的文件备份在.codex-checkpoints/p4-5-global-glass-20261010/。提取共享LiquidGlassFilter，复用已验收的真实背景采样、原生DPR轮廓位移/RGB三通道分离：blur(3px)、saturate(1)、distortion=3、aberration=1、#f7ffe0染色7%。原24px侧栏圆角、999px胶囊、760px全屏宽度和40px底部留边不变；文字不经过filter，减少透明和系统强制颜色仍可覆盖。
- GlobalLiquidGlass稳定挂在App旁，以共享ResizeObserver/IntersectionObserver及MutationObserver发现可见材质；同几何共享位移图，隐藏/卸载释放，尺寸/DPR变化才重建，每帧最多创建3张图，无滚动/播放进度轮询或常驻动画循环。只写容器标记/CSS变量，不插入或重排React子节点，不触碰player/唯一Audio、IPC、数据库、权限、依赖和锁文件；独立DEV对比预览保留。
- 保留268项前端测试并新增8项范围/几何共享/资源释放/低透明/StrictMode/交互与Audio不重挂载/无逐进度计算/失败回退/当前背景对比度回归，26文件276项及npm run build通过。当前对比度测试针对既有浅背景和全屏暗化封面，不代表未来任意自定义背景。Rust134项、offline/locked严格Clippy与构建在本轮先前检查通过；收回范围后后端无修改，既有MSVC linker_messages等提示保留。
- 收回范围后浏览器界面核对亮暗侧栏、普通/全屏播放胶囊使用SVG滤镜；button[data-liquid-glass]和使用SVG backdrop-filter的按钮均为0，侧栏返回键背景透明、全屏退出键保留原8px模糊。布局脚本仅更新获准材质断言并通过语法检查，未声称本轮完整脚本或400–1920px全矩阵重新运行。减少透明的双向行为由单元测试覆盖；浏览器无Tauri IPC，业务操作不作为原生验证。
- 开发进程退出后确认无应用/1420监听，最终用隐藏后台启动器执行npm run tauri dev并确认应用响应和1420监听，日志保存在上述检查点tauri-dev.stdout.log/tauri-dev.stderr.log。曾只读确认原生全屏播放胶囊与原按钮显示正常、用户音乐正在播放；最终重启后主界面可见，随后窗口最小化，未自动恢复窗口或改变播放/队列。完整侧栏界面复核截图在上述检查点visual/scoped-glass-sidebar-browser.png（隔离浏览器）；原生截图在visual/scoped-glass-native.png。临时CDP19227和沿用WebView profile仅进程环境，未写项目配置。本轮改动未提交、未打包；最终材质观感由用户人工验收。



### 7.27 P4.5 歌词拖动、列表封面与个性化背景（2026-10-11，待人工验收）

- 用户要求继续未完成任务，批准续接P4.5任务3–5。修改前保存检查点42dd333（包含上一轮限定范围的SVG玻璃成果）；根文档备份、测试输出、开发日志和原生截图在.codex-checkpoints/p4-5-remaining-20261011/。液态玻璃仍仅用于左侧双轨侧栏、全局及播放器底部胶囊，所有按钮保持原样。
- MusicLyrics增加Pointer Events拖动（兼容鼠标/触摸/触笔）：超过5px才捕获指针，手动滚动时暂停自动跟随，按歌词视口中心最近句显示时间，松开/取消/失焦立即恢复跟随；拖动不自动seek，普通点击及0秒歌词跳转保持。切歌、歌词替换、卸载清理捕获/监听/动画；滚轮/键盘浏览原2.5秒暂停保持。未改player.ts或Audio所有权。
- TrackArtwork为搜索、三源队列、曲库、歌单歌曲与歌单摘要提供统一缩略图及无图/损坏占位。可视区域才解析本地library_resolve_cover，独立RequestScope过滤迟到结果并取消，封面不阻塞播放。在线歌单保留coverImgUrl；本地歌单摘要使用首曲，快照仅允许既有音乐图片服务公开封面URL（统一HTTPS、拒绝凭证/端口/其他主机），继续禁止音频直链/本地asset路径落盘。旧空封面快照使用占位，无数据库迁移。
- backgrounds.rs提供read/pick/commit/reset/discard五个窄IPC，原生Rust选择器是新增路径唯一入口；窗口/目标绑定15分钟选择token，最多16个待提交，预览/正式背景分别授权单文件，替换/恢复撤销本槽位，不影响音乐/封面授权。配置存app_config_dir/backgrounds.json，记录规范路径、类型、尺寸和文件指纹，不保存asset URL；复用atomic_write，损坏配置/失败写入保留旧文件，两个目标独立更新，重启重新校验授权；失联/改变显示错误并回退默认。capabilities、CSP:null、asset scope=[]和锁文件均保持。
- 支持JPG/JPEG/PNG（≤25MiB、≤1600万像素、单边≤8192），GIF（≤16MiB）及MP4（≤256MiB）；动态背景≤2073600像素、单边≤1920，支持竖屏。Rust检查扩展名/文件头/体积、图片尺寸；WebView在12秒预算内解码尺寸后才提交token（MP4不自写复杂容器解析器），不能解码/超限不提交。原始文件改动需重新选择；不转码、不承诺特定帧率或所有机器零卡顿，实际MP4编码支持和持续CPU/GPU表现需人工验收。
- BackgroundProvider稳定包裹App；主界面/播放器背景独立，静态图片cover适配，MP4 muted/loop/metadata且不创建Audio。页面隐藏、窗口失焦、播放器关闭/打开遮蔽主界面以及prefers-reduced-motion时暂停视频；GIF移除动画src改用一次canvas静态帧。视频卸载释放src/load、StrictMode重放恢复src，异步probe卸载中止并丢弃token。亮暗蒙层及全屏深色蒙层对最黑/最白背景的指定文字色计算对比度≥4.5；这不是任意图片每个控件像素的原生合成保证。
- 保留原276/134及原断言，新增14项前端和6项Rust回归，当前28文件290项前端、Rust140项通过。全量前端用npm test -- --maxWorkers=4（与Rust编译同时运行的默认高并发曾出现3项5秒超时，未放宽断言/超时）；npm run build、cargo test --offline --locked、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过。局部最终视频生命周期修正后重跑背景/歌词19项与构建，再跑全量290项通过；既有MSVC linker_messages提示保留。
- npm run tauri dev已隐藏后台启动并保留，应用响应正常，原生设置页两套选择入口可用，实际原生选择器打开及取消后默认路径/按钮恢复已观察。截图native-background-settings.png、日志tauri-dev.stdout.log/tauri-dev.stderr.log位于检查点目录。沿用原WebView profile，无新增CDP参数，不操作播放/队列/曲库/账号；实际图片/GIF/MP4显示、重启恢复、歌词拖动听感和封面观感由用户在当前窗口人工验收。本轮无安装包，功能改动未提交。



- 原生开发日志00:51:26出现一次ResizeObserver未投递通知提示；后续日志未重复，应用仍响应，来源尚未定位，不作为零控制台错误或完整原生视觉通过的证据。若验收可稳定复现，再据具体操作定位，未全局屏蔽error。

### 7.28 P4.5 背景遮挡/播放器占位与品牌图标修复（2026-10-11，待人工验收）

- 用户明确授权立即修复。先保存完整工作区补丁、未跟踪文件和根文档，备份在 `.codex-checkpoints/p4-5-background-brand-fix-20261011/`，HEAD 仍为42dd333；没有提交或覆盖上一轮成果。上一轮7.27/第三十六节的全局蒙层方案已被本轮要求取代。
- 根因：BackgroundSurface渲染86%亮暗全屏scrim；App.css两处 `.mp-mask > *:not(.mp-bg)` 将背景覆盖为relative并参与flex布局。移除scrim DOM/CSS，两处旧规则排除custom-background；app背景fixed/inset0/z-1，player背景absolute/inset0/z-1，宿主isolation:isolate保证负层仍可见。图片/视频保持opacity1、无filter/backdrop-filter、object-fit:cover，无全局染色或模糊。只对顶部标题、歌词/歌曲信息提供局部对比底色；默认背景和既有限定范围玻璃不变。
- AppBrandIcon使用本地11品牌映射：爱奇艺/优酷/腾讯视频/QQ音乐/酷狗为官网彩色favicon；哔哩哔哩/网易云为Simple Icons SVG，DeepSeek/ChatGPT/Kimi/豆包为Lobe Icons SVG。来源、固定提交和许可在public/brands/README.md；不增加包依赖或运行时网络。Kimi白色标记配黑底、ChatGPT黑色标记配白底，原18/19px尺寸保持。新建同名常用应用也识别品牌；被替换的内置项仍走分类回退，损坏图片回退分类图标。
- 管理应用的添加/编辑均可上传PNG/JPG/WebP（最多2MiB、4096单边），解码后居中缩至96×96 PNG（最多100000字符）保存为可选iconData；上传优先、可恢复默认，未知自定义应用保留分类图标。异步解码支持取消/超时/卸载清理，保存等待处理完成；wb_apps旧结构兼容，加载拒绝远端/主动SVG图标值。saveApps失败不提交React状态，表单保留并提示，防止图片触发存储配额后假成功。
- 最终前端29文件296项（保留290项基线，更新与当前要求冲突的蒙层/线性图标断言并新增6项），npm run build通过；Rust140项、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked通过，既有MSVC linker_messages保留。本轮不改Rust/IPC/权限/数据库迁移/音乐引擎/锁文件。
- scripts/background-brand-browser-smoke.mjs在隔离Edge/模拟IPC验证11个本地图标均解码成功，实际上传/保存/重载/恢复；亮暗主题、640/1280/1920宽度的普通/全屏，添加背景前后stage/record/lyric/bar几何完全一致，背景覆盖整个视口且无滤镜/透明度/额外子蒙层，Audio对象/src/12秒seek/暂停和队列不变。另以临时真实WebM验证同一video元素层级/静音循环/减少动态效果暂停；不等于后端MP4编码接受或真实用户文件验收。截图在备份visual/并已查看；原layout脚本仅同步品牌选择器，本轮不声称全量旧脚本重跑。
- 复用正在运行的npm run tauri dev，Vite热更新展示当前修改；保留用户窗口/播放/曲库/账号，不自动操作原生界面。最终照片/GIF/MP4原图色彩、原生背景持久化与交互观感由用户验收。本轮未生成安装包。

### 7.29 P4.5 歌单/队列抽屉定位严重回归修复（2026-10-11，待人工验收）

- 用户报告歌单与队列不论背景均落到左下，要求暂停其他任务优先修复；本轮只处理抽屉回归与相关验证。修改前完整补丁/未跟踪文件/根交接文档备份在 `.codex-checkpoints/p4-5-drawer-regression-20261011/`，HEAD仍42dd333，未提交现有工作。
- 已确认是上一轮主代理CSS修改引发：App.css两处通用子项选择器新增:not(.custom-background)后，优先级从0,2,0变为0,3,0，超过ui.css的.mp-mask>.music-drawer，覆盖position:absolute/z-index:9为relative/1。修复前隔离Edge实测无背景640px普通模式抽屉top708.94、bottom900（视口840），正文流占位且右距40，断言明确失败；不是猜测，之前背景矩阵漏掉抽屉呼出。
- 两处规则改为仅选普通流内容的.mp-mask > :where(.mp-top,.music-stage,.mp-bar,.mp-library,.mp-error,.mp-lyric-hint)，优先级0,1,0；不再对所有直属子项设置定位与层级，抽屉/背景/搜索结果各自拥有定位。保留原抽屉absolute/right16/top88/bottom按胶囊高度避让/z9，窄屏right10/top70。播放器原已createPortal到body，抽屉是覆盖全屏fixed/inset0/z300的.mp-mask直属子项，确认没有挂在App侧栏/正文，无需再次Portal丢失主题和高度变量。背景仍无全局蒙层；不改业务或Audio引擎。
- 更新已有背景CSS防线与队列/歌单Portal挂载断言，前端29文件296项、npm run build、git diff --check通过。扩展background-brand-browser-smoke：48组（队列/歌单×有无背景×亮暗×普通全屏×640/1280/1920）逐次真实呼出，验证计算样式absolute/z>=9、父容器fixed且直接挂body、右距/顶部/底部/可点击命中/动画、单抽屉/关闭与Audio/src/seek/暂停/队列保持。16张1280px抽屉截图在visual/，已查看有无背景代表图；before/保留修复前错误截图。
- scripts/playlists-browser-smoke.mjs重跑通过：亮暗歌单详情/右键菜单Portal/从详情新建/添加歌曲/M3U预览与确认/全屏/减少透明效果，使用隔离内存IPC且不触碰个人数据。Rust未修改，本轮未重跑140项/Clippy；最新后端验证仍为7.28结果，未宣称本轮新完成。
- 本轮起始已无Tauri进程和1420监听，重新以隐藏后台启动器执行npm run tauri dev，沿用p4-4-step1的WebView profile且未新增CDP参数。确认原生窗口标题个人工作台、Responding=true、Vite1420与当前App.css热更新；开发日志/启动器位于备份目录。保留窗口供用户人工验收，不自动操作原生播放/队列/曲库/账号，未打包。



### 7.30 P4.5 歌词通透、亮色侧栏/胶囊对比度与DEV入口清理（2026-10-11，待人工验收）

- 用户要求移除普通/全屏歌词矩形遮罩、增强亮色侧栏对比度、删除液态玻璃DEV按钮，并追加亮色全局胶囊对比度。修改前补丁/未跟踪文件/根交接文档备份在.codex-checkpoints/p4-5-immersive-contrast-cleanup-20261011/，HEAD仍42dd333；保留既有背景、品牌及抽屉修复，不提交或打包。
- 原因是personalization.css在自定义背景下给普通歌词与全屏mp-full-copy添加了深/浅底色；已删除这两条底色规则。mp-lyric-panel/mp-full-copy/mp-lyric统一transparent，无边框/投影/背景模糊。自定义背景下歌词使用浅色、当前句暖色及局部text-shadow；亮色默认背景原深色歌词仅在无自定义背景时应用，避免旧高优先级规则将文字染暗。不改容器尺寸、歌词mask渐隐/滚动spacer、Pointer拖动/点击seek/自动跟随逻辑，不新增全局遮罩。
- 亮色两轨侧栏、普通/全屏播放器胶囊、收起播放器后的全局player-dock使用82%中性浅色局部填充及不透明深色文字/图标；次要文字加深，进度/音量轨道与滑块增强分离。保留3px blur/saturation1/SVG折射、RGB分离、边缘高光及原布局；暗色玻璃参数不改，减少透明效果时仍使用实底。全屏亮色胶囊也统一深色控件，避免浅底配白字。
- main.tsx移除DEV懒加载与挂载；删除LiquidGlassPreview.tsx和liquid-glass-preview.css，清理globalGlass的lg-preview实验页专属排除。保留生产GlobalLiquidGlass/通用LiquidGlass及显式data-liquid-glass-off语义。过时预览交互测试替换为通用玻璃blur与Canvas失败降级测试；原几何/生命周期/播放/歌词回归保留，光学测试补黑白背景及选中填充对比度。
- 前端29文件296项与npm run build通过。background-brand-browser-smoke完成48组队列/歌单×有无背景×亮暗×普通全屏×640/1280/1920右侧定位、遮挡/关闭/动画矩阵，增加歌词各层计算样式透明与实际文字色、无DEV按钮/旧preview=liquid-glass参数不启用调试页、亮色纯白/纯黑/彩色花纹背景合成像素对比度；包含可见工作台辅助轨与全局胶囊，最低5.13:1，普通/全屏播放器胶囊最低7.85:1（采样检查，不宣称任意用户壁纸全像素保证）。保留图标上传/动态背景及同Audio/src/12秒seek/暂停/队列检查。
- layout-browser-smoke全量复验通过：400–1920px普通/全屏、长中英文歌词换行与当前句居中、封面异步/唱针、同Audio播放暂停与关闭重开、抽屉避让、亮暗及减少透明/动态效果。代表截图在visual/与layout/且已查看，包含亮色歌词/花纹侧栏与胶囊/暗色全屏。未修改Rust，本轮不重复Rust140/Clippy，最新后端结果见7.28。
- 本轮开始无workbench-tauri进程或1420监听，使用备份目录start-tauri.ps1隐藏启动npm run tauri dev，沿用p4-4-step1 WebView profile，无新增CDP参数。原生个人工作台窗口Responding=true，Vite1420及CSS热更新正常；保留窗口供用户验收。测试使用隔离Edge与模拟IPC，不操作原生播放/队列/背景/曲库/账号；真实图片/GIF/MP4、原生手感和观感待人工验收，既有MSVC linker_messages提示保留。



### 7.31 P4.5 恢复通透玻璃、仅增强前景与歌曲信息显示（2026-10-11，待人工验收）

- 用户纠正上一轮82%浅色填充使液态玻璃变为实底，明确只允许调整文字，并说明歌曲信息是原有内容消失而非要求重新设计位置。本轮备份在.codex-checkpoints/p4-5-glass-foreground-repair-20261011/；此前7.30的82%填充方案已撤回，历史采样数字不代表当前透明材质结果。
- global-liquid-glass.css恢复原材质：亮色侧栏/普通播放器胶囊/全局dock为7%浅黄叠加10%白色，亮色全屏沿用原18%深色玻璃；保留3px blur、saturation1、SVG折射/RGB分离、边框高光及投影。ui.css恢复胶囊8%浅色fallback，撤销侧栏82%变量覆盖和上一轮轨道/滑块改色。暗色材质保持。
- 亮色仅更改前景：文字/图标用不透明浅色字、深色text-shadow与0.3px字边，SVG图标只在自身加drop-shadow；不在整岛上施加前景filter、不加全局遮罩。Chromium按钮默认不继承text-shadow，已在这些表面的按钮显式继承；暖色播放按钮维持深色图标且无字边。减少透明效果仍为原有实底偏好，并修复全屏实底时间文字继承白色的问题。
- 歌曲信息没有新增或移动DOM；普通模式仍在唱片下方，全屏仍在歌词上方。用户截图中的普通模式歌名/作者节点可见，未复现数据丢失；检查发现自定义背景下普通作者仍被旧亮色选择器染暗，已用限定父级的更明确选择器修复，歌名/作者统一浅色+文字阴影，并取消旧背景标签。两模式原有信息加flex-shrink:0防止挤压折叠，不修改歌曲状态、播放或歌词交互。曾临时尝试普通模式新增歌词上方包装，但按用户纠正完全撤回，PlayerParts最终布局与修改前一致，不以此冒充恢复。
- 保留296项并新增歌曲信息普通/全屏切换回归，前端29文件297项、npm run build通过。光学回归断言材质alpha确切为.18/.1，文字边缘对比度独立计算；不再用白色实底保证任意壁纸平面文字4.5对比度。visual-contrast增加前景字边/阴影/图标核对，减少透明效果仍实际采样背景并保持4.5门禁。
- background-brand-browser-smoke在白/黑/彩色花纹背景确认原玻璃alpha与SVG，前景阴影/字边及图标可用；歌曲信息非空、有可见尺寸/视口位置、全屏位于歌词上方、自定义背景实际文字色正确。48组有无背景×亮暗×普通全屏×队列/歌单×640/1280/1920矩阵及图标/图片视频/同Audio/src/seek/暂停/队列检查保持。layout-browser-smoke全量复验通过400–1920、歌词居中/长句、封面/唱针、关闭重开、抽屉避让、主题及减少透明/动态。代表截图已查看，visual/与layout/位于备份目录；不能声称用户实际消失场景已原生复现。
- 复用正在运行的npm run tauri dev，通过Vite更新；未操作原生播放/队列/背景/曲库/账号，保留供用户复验原有歌曲信息和玻璃观感。Rust无修改，本轮不重跑Rust140/Clippy，无新安装包。

### 7.32 全部已完成功能归档、P4.5 验收完成与正式发布（2026-10-11）

- 用户明确确认“P4.5 全部验收通过”，并要求记录整个项目全部已完成功能、Git 保存及 release 打包。**P4.5 状态：已完成，已人工验收通过**；历史 7.24–7.31 和 AGENTS 第三十三至四十节的待验收描述不再阻塞当前交付。完整功能清单见 1.1，覆盖原有业务、P0/P1/P2、P3 和 P4.1–P4.5；未实现边界单独列出，未扩大功能范围。
- 最后两处收尾仅修改 personalization.css：自定义背景下歌名用字形 drop-shadow 在省略裁切之后绘制，去掉矩形边缘且保留 ellipsis；亮色右侧队列空提示取消歌词黑阴影，颜色与抽屉标题一致。作者、歌词交互、抽屉几何、背景、液态玻璃、播放逻辑均保持。检查点与视觉证据在 .codex-checkpoints/p4-5-two-text-details-20261011/。
- 最终玻璃只用于双轨侧栏和全局/播放器胶囊；亮色常规为 7% 染色叠加 10% 白底，全屏沿用 18% 深底，3px blur/SVG 折射/RGB/边缘高光保持。对比度增强限定文字/图标；不可重新引入 82% 实底、全局灰白蒙层、歌词矩形底色或 DEV 入口。
- 主背景 fixed、播放器背景 absolute/inset:0，隔离负层级且不占文档流。MusicPlayer 稳定根层/Portal、唯一 Audio 和媒体所有权保持；抽屉顶层右侧 absolute，高于内容，不能将全部 mp-mask 直属子元素重设 relative。
- 本轮前端 29 文件 / **297 项**、Rust **140 项**、offline/locked 严格 Clippy 及 Rust build 通过；既有 MSVC linker_messages 仍存在。前端构建在最后文字修复后已通过，正式发布由 hook 再构建一次，不绕过门禁。最后两处修复前首次前端高并发与构建同时运行触及 2 项 5 秒超时，降低并发后及本轮 npm test -- --maxWorkers=2 全量通过，未更改断言或超时。
- 隔离 background-brand-browser-smoke 在最后文字修复后通过 48 组抽屉矩阵、有无背景/亮暗/普通全屏/640–1920px、原玻璃前景、品牌上传/图片视频及同 Audio/src/seek/队列；歌名阴影不再被裁切，亮色空提示与标题同色且无阴影。此前 layout/playlists 浏览器与真实事务/文件验证保留。自动化证据与本次用户人工验收分开，不推断所有外部服务和设备均已端到端测试。
- 文档根副本与仓库副本同步；PROJECT_SUMMARY.md 首次加入应用 Git 仓库，AGENTS.md 保留全部原有协作契约；docs/P4_PLAN.md 标记阶段完成，README 旧 85/13 与暂停描述纠正。发布前文档/补丁检查点在 .codex-checkpoints/p4-5-final-release-20261011/。
- 验收成果已保存为 Git **8735974de04f3ef701b0c0e3915a5ae765be5256**（完成P4.5验收收尾并归档全部已实现功能）。随后 **npm run release 成功、退出码 0**：tauri build → hook 的 npm run build（TS/Vite通过）→ release优化编译 → Windows x64 NSIS，未绕过门禁。当前版本仍为0.1.0，不改变业务数据、账号、权限或两个lockfiles；后续文档发布记录提交不改变安装包功能代码。
- 安装包：`src-tauri/target/release/bundle/nsis/workbench-tauri_0.1.0_x64-setup.exe`，**35,934,251字节（34.27 MiB）**，生成时间 **2026-10-11 03:44:28 +08:00**；SHA-256：`4EAF2FDD4FF6F39850261FB7C21747BA91B8DC0AA87C66331EF7DAFAACE6BB98`。
- Release可执行文件：`src-tauri/target/release/workbench-tauri.exe`，42,888,704字节。发布清单保存在工作区`.codex-checkpoints/p4-5-final-release-20261011/release-manifest.json`。构建保留既有MSVC linker_messages，另有STATIC_VCRUNTIME配置弃用提示，均未阻断发布；未为消除提示扩大修改范围。安装器未自动安装到用户系统，打包成功不等同于新安装/升级流程已实测；本轮未操作用户原生播放或队列。

### 7.33 动态照片背景、独立声音与自动应用图标（2026-10-11）

- 用户补充实际不动的是JPG动态照片，并要求可独立关闭背景声音而保持画面运动；本轮同时接续新增应用自动识别官方图标。检查点为b0708ba，根文档和工作区补丁在`.codex-checkpoints/motion-photo-icons-sound-20261011/`。此前P4.5已完成/已验收结论保持，本轮是用户授权的后续增强，尚待本轮原生人工验收。
- 直接原因是背景按扩展名将动态照片作为普通JPG。新增motion_photo.rs解析JPEG APP1/XMP的MotionPhoto目录或旧MicroVideo偏移，校验内嵌MP4范围/ftyp/tkhd尺寸，提取到应用缓存并以原受控单文件asset/Range播放。保留原JPG及配置路径，不上传/转码/改写原文件；旧静态JPG配置若文件未变，读取时自动识别返回动态资源。缓存只清理本模块生成且不被任何背景授权持有的MP4，清理错误保留低噪声诊断，不把已保存设置误报失败。
- 主界面与播放器各有“背景声音”开关，默认关闭，使用wb_background_sound_v1独立保存。声音切换仅改video.muted，不重设src/seek、不pause/load，不影响现有音乐Audio/队列/进度。若浏览器拒绝有声自动播放，回退静音继续画面并提示。隐藏/失焦/减少动态偏好仍暂停动态背景；此处是声音与动画解耦，不撤销用户的减少动态偏好。原背景不占位/无全局遮罩/歌词透明/玻璃材质保持。
- 新增application_icon IPC：网址只请求目标origin的首页、官网声明的icon/apple-touch-icon和favicon回退；HTML5 tokenizer支持非XML HTML/实体/base并忽略script伪标签，不发送启动网址查询参数、账号或cookie。逐跳校验公网HTTP(S)/DNS并固定解析结果，单响应2MiB、整体6秒、最多4任务；PNG/JPEG/WebP/ICO统一解码为96×96 PNG。EXE/本地LNK经Windows Shell提取图标，初始化/释放COM与GDI句柄，不启动程序，不根据任意名称搜索猜品牌。
- AppIconPicker按目标500ms去抖获取，上传优先；自动图标与目标绑定，旧请求/卸载结果忽略。autoIconData/autoIconTarget随wb_apps保存，离线继续使用缓存，获取失败回退原品牌/分类并允许上传。添加/编辑等待当前图标处理完成，保存失败仍保留表单。应用管理弹窗改body Portal，修复有全局播放胶囊时“添加应用”按钮被遮挡的真实浏览器回归。
- 不增加SQL迁移或放宽asset scope/CSP；npm lockfile保留，Cargo lockfile保留并记录新增直接引用的已有XML/HTML/base64依赖和图标WebP解码依赖。HEVC是否可播放仍依赖系统解码能力；本机已安装HEVC扩展，实测用户原图内嵌1280×720、3.908667秒、6712106字节HEVC视频可解码、画面像素变化。
- 自动验证：前端30文件302项，Rust145项常规回归通过；另两个明确忽略于常规离线门禁的专项已手动运行：用户原始动态照片解析通过，Python官网真实图标获取通过。百度官网首次现场请求未获取到图标，不宣称所有网站保证成功；按原回退路径处理。background-brand-browser-smoke保持48组亮暗/宽度/普通全屏/抽屉矩阵，新增真实照片画面变化、开声再静音后同video/src且loadstart=0、音乐Audio/12秒seek保持，以及自动图标添加/保存/重载。代表截图已查看。npm run build、cargo clippy --offline --locked --all-targets -- -D warnings、cargo build --offline --locked全部通过；MSVC既有linker_messages保留。layout-browser-smoke全量400–1920px、亮暗/玻璃/歌词/封面/抽屉/同Audio检查通过。
- npm run tauri dev已隐藏启动辅助进程并保留可见原生窗口（Responding=true），复用p4-4-step1的WebView profile。临时CDP19227仅绑定127.0.0.1/本次环境，不写项目配置。原生只读调用确认主界面与播放器的已有JPG配置均返回video/motion_photo且授权成功；独立静音视频探针验证真实WebView2播放原图HEVC，0.86秒48帧，并保持音乐Audio/src/queue/暂停状态。真实application_icon IPC从Python官网取图并解码96×96成功。未自动切页/切歌/改队列/选背景/改账号或偏好；原生开关手感与实际听感由用户验收。隔离Vite1421测试服务已结束，1420开发窗口保留。
- 本轮未生成新安装包，7.32的34.27MiB正式安装包仍对应旧验收版本。真实原生听感、选择器体验与新功能最终人工验收由用户完成。

### 7.34 WorkBuddy网站/本地程序图标与添加窗口回归（2026-10-11）

- 用户提供WorkBuddy登录网址与`"D:\Workbuddy\WorkBuddy.exe"`，报告自动图标失败和添加窗口移出即关闭。修复前检查点在`.codex-checkpoints/workbuddy-icons-dialog-20261011/`，包含HEAD、全部已有未提交补丁、未跟踪源码和父目录文档，保留7.33增强。
- 官网首页声明的真实图标为CDN的SVG，`/favicon.ico`返回404，旧位图解码器无法处理。新增最小功能resvg依赖，将SVG矢量图形在后端绘制为96×96 PNG；禁用外部/内嵌image href资源加载、脚本不执行、不加载系统字体，限制输入/尺寸并拒绝空图和错误HTML，前端和偏好继续只存PNG。保留原公网逐跳DNS校验、整体超时及不发送启动URL查询参数的规则；Cargo.lock记录依赖，不删除锁文件。
- 原生EXE专项首次复现`DrawIconEx`无效图标句柄(0x8007057A)，并非只由路径引号造成。现在优先ExtractIconExW直接读取EXE内嵌图标，无法取得时再用Shell并检查句柄；释放所有获得的HICON/COM/GDI资源，不启动WorkBuddy。前后端统一去除成对外层引号及首尾空白，保留路径内部空格；添加/编辑验证与保存、自动图标目标绑定使用同一规范值，兼容已有带引号目标。
- AppIconPicker失败后提供“重新识别图标”，无需改目标即可重试；上传优先、缓存离线可用、迟到结果隔离保持。管理窗口代码无mouseleave关闭处理，旧外侧mask点击会关闭；本轮移除该关闭分支，只通过“完成”关闭，鼠标移出、失焦、外侧点击和拖选释放均保留窗口与输入。
- 验证：前端30文件304项、npm run build；Rust147项常规回归/3个专项默认忽略、严格offline/locked Clippy及build全部通过。新增引用SVG像素/透明边缘/越界与错误内容、引号路径、重试和窗口保留回归。本轮明确运行WorkBuddy真实网站与用户EXE两个专项均通过（EXE含带/不带引号）；原先Shell失败已由直接资源提取修复。MSVC既有linker_messages提示保留。
- background-brand-browser-smoke的48组亮暗/尺寸/普通全屏/抽屉矩阵通过，并用真实鼠标验证移出/点击外侧/拖动释放保留草稿、图标失败重试、两类目标添加及重载缓存（UI的IPC为隔离fixture）。同时确认用户HEVC动态照片画面像素变化、声音开关后同video/src且loadstart=0、音乐Audio/12秒seek保持。代表管理窗口截图已查看。
- npm run tauri dev已启动并保留，原生窗口Responding=true。真实WebView2 application_icon调用分别获取官网、裸EXE与带引号EXE，全部解码96×96；EXE两种路径PNG完全一致，官网/本地两份图标已目视核对。只读探针保持用户音乐Audio/src/queue/暂停状态，不改应用列表、账号或背景偏好。临时localhost CDP沿用本次环境参数，不写配置；隔离Vite1421已结束，1420桌面开发版保留供用户验收。两份AGENTS/SUMMARY同步，本轮未提交Git或重新打包release。

### 7.35 QQ音乐第一阶段：后端框架、严格凭证与有限降级（2026-10-11）

- 用户批准先保存恢复检查点，仅实施后端第一阶段，并要求复杂签名/空搜索时先框架和提示，不继续死磕VIP直链。修改前HEAD为2abe7facc3ab0e4015e65fa656f9577b49ff3fa5，完整历史bundle/补丁/文档在`.codex-checkpoints/qqmusic-phase1-20261011/`，bundle已校验。
- 新增`music/qqmusic.rs`和credentials/request/response/diagnostics/tests；`music.rs`增量接入现有search/lyric/play_url，account.rs增加QQ验证及独立字段。复用共享HTTP Client和外层window/requestId取消；单接口2秒、整操作5秒，含响应体读取/解析，最大2MiB。
- 搜索DoSearchForQQMusicDesktop、歌词GetPlayLyricInfo、Vkey CgiGetVkey；最多一次历史zzb签名，签名与发送JSON同一字节。新版复杂签名、VIP音质和第三方解析未扩展。搜索双空明确提示可能暂无匹配或接口/签名受限；空地址/业务拒绝保留分类并显示“该歌曲暂无版权/需VIP，或解析失败”。HTTP/顶层/模块/data状态分开校验，错误不吞成空成功。
- 歌曲使用songmid身份、毫秒时长和原MusicItem DTO；歌词支持明文/Base64 UTF-8/实体/0秒，缺失/损坏/不支持加密报错。凭证格式与候选登录身份验证成功后才经原Mutex原子保存，失败保留原文件和其他平台；昵称不作为有效凭证证据，clear不联网。日志只含操作/签名模式/耗时/码/数量/长度，不含用户内容或凭证。
- 验证：前端304项和build通过，Rust原147项保留并增加23项，170常规项通过/4专项默认忽略，严格offline/locked Clippy及build通过。既有MSVC linker_messages保留。覆盖元数据/歌词/空URL/状态分类/签名字节一致性/脱敏/账号失败保留/有限重试/真实本地HTTP响应体超时与超限/RequestId取消及重用。
- QQ匿名官方网络专项已显式通过：unsigned/legacy_zzb搜索HTTP200、code0但列表为空，返回upstream_rejected；歌词成功解码，Vkey104009按service保留并显示播放失败提示，匿名账号1000按auth_required拒绝。首次冷连接2秒超时已保留日志；没有为通过测试放宽预算。
- npm run tauri dev已启动，原生窗口Responding=true并保留供人工验收。真实WebView2 IPC验证非法输入、早取消、无效Cookie拒绝且不保存；未配置QQ时搜索降级、歌词2548 UTF-8字节/68行、Vkey空地址返回unavailable。现场接口可返回业务拒绝或空地址，均未取得可播直链。同Audio对象/src/队列/暂停状态保持，不修改账号/业务数据/背景偏好。
- 使用原P4.4 WebView profile；临时CDP127.0.0.1:19227仅本次进程环境，不写项目配置。检查点含Cargo日志、官方网络日志、native-qqmusic-smoke.mjs/json。详细边界与只读验收命令见`docs/QQMUSIC_PHASE1.md`。
- V13、前端QQ适配器/标签/第四队列和侧栏/UI均未开始。没有真实QQ凭证成功验证或VIP播放证据，尚待用户人工验收；本轮不自动提交Git或打包。P4.5原验收和7.32正式发布状态保持。

### 7.36 QQ音乐第二阶段：安全V13、MusicService与独立四源UI（2026-10-11）

- 用户明确授权第二阶段；修改前工作树干净，HEAD dba0c160ec18017592733908fef4db583f47c97b。检查点`.codex-checkpoints/qqmusic-phase2-20261011/`含已校验完整Git bundle、补丁/根文档和通过SQLite backup API生成的一致性数据库。完整交接、回退与验收路径在docs/QQMUSIC_PHASE2.md。
- V13只重建playlist_tracks、music_lyric_cache、music_lyric_overrides，source/target_source/matched_source增加qqmusic，V1–V12 SQL/元数据不变。显式复制所有字段，原SQLx迁移事务内做计数/外键保护、替换表和恢复索引；保留UUID、JSON、位置、时间、唯一约束、其他CHECK和外键。manual_search选中来源仍只网易云，不借迁移扩大歌词匹配范围。真实SQLx测试验证故障在DROP/RENAME后也完整回滚，版本记录不提交。
- SourceId/TrackRef/桥接/默认服务/online adapter新增QQ；独立请求ID、取消、缓存身份和错误分类保持。QQ歌词启用、URL best_effort、平台歌单unsupported；混源结果拒绝，空/空白/nullURL明确降级不缓存，QQ失败不走酷狗回退。四队列/索引/HMR纯数据快照独立，旧三源快照兼容，释放旧Audio且不自动续播。
- 顶部标签按网易云/酷狗/QQ音乐/本地曲库，各自保留搜索输入、结果与错误，切换过滤旧请求。QQ当前音源/队列/本地歌单提示正确。Rust歌单/歌词目标校验同步QQ，官方y.gtimg.cn封面以确切域名加入白名单；M3U QQ暂明确unsupported，防止原unreachable分支panic及破坏导出文件。
- 侧栏QQ音乐项与官方favicon本地资源原已存在，本阶段复用并补验证，不创建重名项、不重置自定义应用、图标优先级或三级导航。QQ账号UI、侧栏切源和QQ M3U链接留后续，不继续复杂签名/VIP投入。
- 自动回归保留原304/170并新增8/5：31文件312项前端、175项Rust通过（4个既有按需专项默认忽略），npm build、Cargo offline/locked完整test/严格Clippy/build全部通过。两个lockfiles不变。真实SQLx磁盘升级/重开/约束/来源去重/FK/索引与故障回滚均覆盖。
- scripts/qqmusic-browser-smoke.mjs通过四源顺序/独立搜索和错误/官方图标解码/空地址分类及400/736/1024/1600px亮暗检查，代表截图已目视核对；隔离生成WAV验证真实HTMLAudio的QQ播放/暂停/seek/非当前队列/HMR单owner，测试不访问个人DB/账号，也不冒充QQ真实直链通过。
- npm run tauri dev原会话已重编译并保留可见/响应正常原生窗口；真实DB已迁移V13 success=1，全部业务表行内容与检查点一致，integrity/FK检查通过。原生只读MusicService探针确认四标签、QQ歌词available；搜索仍upstream_rejected并正确提示暂无匹配或接口/签名受限，Audio/src/四队列/暂停状态保持。开发日志既有ResizeObserver通知提示保留，专项隔离浏览器无pageerror。
- 本阶段代码完成，停在人工验收边界，未自动开始下一阶段、未提交或生成新安装包。7.32正式发布仍为旧验收产物；真实QQ账号/VIP直链、原生交互手感尚未确认。父目录/仓库交接文档同步。

### 7.37 官方通道修复与媒体会话代理（2026-10-12，待人工验收）

- 用户明确授权本阶段并要求续完；起始HEAD为d8e7d350fee445f8ea8082cfe3001d702c56241d，检查点`.codex-checkpoints/official-media-phase1-20261011/`含完整Git bundle、交接文档与SQLite backup一致性备份（integrity ok），不含凭证。V1–V13、本地asset、四源队列与单Audio保持；不引入LX引擎或插件管理。
- 对比QQ官网当前Page/search/common脚本，标准搜索更新ct24/cv4747474、remoteplace/searchid；当前完整网页仍需要ag-1/sign，本阶段未实现复杂协议。主接口空/拒绝/超时后调用官网smartbox候选接口，实测4首真实songmid及歌词1057字符；UI明确候选数量/时长/VIP元数据可能不完整。一次冷连接超时正确降级，后续复测成功。日志仅方法/主机/路径/参数名/公开客户端参数/长度/状态/数量/耗时，凭证、关键词、sign、直链和歌词正文不输出。
- media_session.rs复用共享Client，监听127.0.0.1随机端口，以不透明UUID租约暴露代理URL；真实URL/Referer/Cookie保留Rust，逐跳检查CDN与凭证域，禁止自动跨域重定向和任意前端URL。支持GET/HEAD/Range/206/416、分块背压、seek、慢头/慢体预算；切歌suspend取消流并短时保留原60秒缓存，重新打开等待取消确认，dispose/窗口销毁release。早取消墓碑、最大会话/连接及过期清理保持有界。
- 三平台账号输入独立密码框，严格验证成功后才Mutex/原子保存，失败保留旧值；网易云无Cookie也调用标准免费播放API/公共外链，QQ匿名Vkey及酷狗匿名解析保留。酷狗搜索正文超时改为独立5秒并正确分类，现场30首结果、1240字符歌词；新增hash歌词检索/下载。酷狗完整token输入已接官方autologin验证，但真实有效账号成功保存未端到端验证；返回不可核验身份时拒绝保存，不假称登录。
- 错误提供NOT_LOGGED_IN/VIP_REQUIRED/COPYRIGHT_RESTRICTED/NETWORK_TIMEOUT以及SIGNATURE_INVALID/UPSTREAM_REJECTED/UNAVAILABLE等，未知空地址不冒充VIP。账号提交按源隔离缓存/在途解析；修复JSON形式trackKey不能用source前缀删除pending的问题，旧账号请求不可复用，本地解析/歌词不受在线账号提交影响。
- 保留原312前端/175 Rust并新增7/13：32文件319前端、188 Rust常规测试通过，6个按需专项默认忽略。npm build、cargo test --offline --locked、严格Clippy及cargo build通过。既有MSVC linker_messages提示不全局屏蔽；两lockfiles保留，Cargo只补代理所需已缓存依赖/特性。
- Rust真实TCP测试覆盖HTTP语义、请求头隐私、取消/过期/所有权/重定向边界。显式运行生成WAV→生产Rust代理→隔离Edge HTMLAudio专项通过：时长10秒、播放、暂停、seek7秒、继续播放。四源浏览器专项覆盖400–1600px亮暗/来源/错误隔离/HMR单owner，代表截图已查看。原生只读探针搜索QQ4/酷狗30/网易云30、QQ/酷狗歌词成功，Audio/src/队列/暂停不变。
- 抽测官方直链仍分别出现网易云404/空URL、QQ空purl、酷狗非JSON响应，明确降级；不能将受控WAV代理通过宣称为真实VIP或匿名免费曲播放通过。开发程序npm run tauri dev保留、Responding=true，临时CDP只绑定127.0.0.1且不写配置，用户账号/曲库/播放未改。详细设计、验证、人工步骤与回退见docs/OFFICIAL_MEDIA_PHASE1.md，日志/截图在检查点目录。
- 当前阶段停在人工验收边界，不进入LX第二阶段；未自动提交或生成新安装包，7.32仍为旧正式产物。父目录与仓库AGENTS/SUMMARY同步。

### 7.38 账号先保存与独立在线验证（2026-10-12，待人工验收）

- 用户明确要求非空即本地保存，覆盖历史严格验证后保存的契约。检查点`.codex-checkpoints/account-save-unverified-20261012/`含已校验完整bundle、HEAD ae42a8b620ebe36490cf3aaaf05c5a3766b214b8、根文档与SQLite一致性备份；不含music.cookie副本，真实凭证不输出。详细说明见docs/MUSIC_ACCOUNT_SAVE.md。
- 只追加V14创建music_accounts，V1–V13原SQL逐字不变；复用DbInstances池并预加载原DB。非空参数化UPSERT写unverified后启动有限时后台验证，保存不做格式/在线准入。失败保持原输入、账号面板和SQLite记录；真实存储错误仍明确失败。旧music.cookie首次按平台导入为未验证并保留文件，SQLite新值优先，清除的空记录阻止旧账号复活。
- music_account_status提供状态/是否配置/版本/验证时间/失败码，不返回Cookie；music_verify_account独立重验。验证任务按平台取消，新保存/清除/重验更新UUID版本，结果按版本CAS提交，旧请求不能覆盖新值。verifying由实际内存任务派生，重启无僵尸加载。共享HTTP与现有代理/本地asset保持。
- 前端账号页四状态：灰色未配置、加载验证中/禁用按钮、绿色已验证账号有效、黄色已保存/未验证。成功保存保留输入并提示后台验证，失败温和提示指定文案，不出现验证造成的红色保存失败；重新验证按钮无需再次输入。轮询仅在账号面板打开时进行，卸载清理，账号/状态读代际隔离保持。酷狗重复字段保留最后有效值，原严格校验只负责验证、不阻止保存。
- 旧319/188用例保留，相关旧语义断言按本次授权更新，新增6/6：33文件325前端/194 Rust常规回归通过（另6个专项默认忽略），npm build、Cargo offline/locked test、严格Clippy/build通过，lockfiles无变化。SQLite测试覆盖异常输入落盘、失败保留、版本隔离、清除/兼容导入/写失败/全迁移磁盘重开；UI测试覆盖三平台温和失败、加载禁用、自动绿标、存储失败和卸载。
- 隔离Edge账号专项与亮暗截图通过并已查看：QQ验证失败仍保存、输入保留、温和Toast，酷狗含重复token保存、后台绿标；不使用真实账号。原生IPC只读状态成功，窗口可见/Responding=true；V14 success=1、integrity ok/FK零错误，原业务表与检查点逐行一致。旧网易云配置已导入为unverified，未自动验证或修改真实凭证。
- npm run tauri dev保留，临时CDP仅本机127.0.0.1进程环境；等待用户输入三个真实Cookie人工验收。未进入LX阶段、未自动提交或重打安装包；父目录/仓库两份AGENTS/SUMMARY同步。

### 7.39 LX第二阶段第一小步：引擎准入（2026-10-12，待人工验收）

- 用户要求直接推进第二阶段，先新检查点→引擎准入→人工验收，再继续Supervisor/Windows Job Object/私有通信/取消与V15。本阶段承接325前端/194 Rust，截图旧312/175与插件V14编号不再采用；账号先保存/独立验证的新契约继续保持。
- 检查点`.codex-checkpoints/lx-engine-admission-20261012/`，HEAD `0074fe75b5d604c46214e19cb7740cab2ab4ea51`，原工作区干净；完整bundle验证通过，SHA-256 `08A886F7976024086B9418FD7B53ADCEBE980E386A452146AE857DC22F444E50`，父目录文档与状态/补丁已保存。本步不迁移数据库，V15前另备份真实SQLite。
- `rquickjs = 0.14.0`锁定，仅std和默认C分配器，新增4个lockfile包而不升级既有版本。main.rs在Tauri初始化前分派内部Worker，`music/lx_source/engine.rs`仅供二进制子进程执行，未接公开IPC/前端。正常应用不创建JS Runtime；账号、媒体代理、四源适配器、player.ts和V1–V14未修改。
- Worker采用一次有界长度帧请求/响应，输入2MiB、输出文本64KiB、JS堆64MiB/栈512KiB、25–1000ms绝对期限；Promise job逐个检查期限。无文件/Shell/网络/Tauri/账号接口；不记录源码或异常正文、不调用不可信toString。当前仅引擎准入，生产Supervisor/Job Object/正式取消和完整安全沙箱尚未完成。
- 新增14项实际OS进程测试：Promise/Unicode、能力边界、同步/异步死循环、微任务风暴、悬挂Promise、内存/栈、异常脱敏、输出限额、畸形帧、JS强杀、native abort及无法协作中断的挂起；父进程强杀wait并继续创建健康Worker。原生故障仅存在于测试fixture，ignored入口由驱动显式调用。
- 325前端、原194 Rust+14新增进程测试、前端/Debug/Release构建和严格Clippy通过；同一14项矩阵针对实际Release exe通过。保留既有MSVC linker_messages。默认并行旧V13/V14测试首次在删除临时数据库时遇Win32 32；未修改原断言、串行完整复测通过，失败日志留存。
- 新增隔离Edge专项，真实Worker超时/OOM/强杀/native abort与本地/网易云适配路径播放并行；同Audio/src/队列、进度、UI心跳/点击、无额外loadstart和暂停seek保持通过。使用生成WAV和模拟网易云IPC，不声称真实VIP/CDN播放已验收。首次测试的播放器遮挡导航问题仅修正测试点击顺序，未改产品界面。
- npm run tauri dev已打开并保留可见窗口，复用既有WebView profile，临时CDP19227仅127.0.0.1/本进程。运行14项故障专项期间，原生13次只读探针最大响应19ms，同Audio/src/四源队列/暂停位置保持；初始readyState=0、未播放，因此原生实际出声留待人工验收，未改真实账号/曲库/偏好。完整记录见docs/LX_PHASE2.md及检查点native-readonly.json。
- 本步完成后停在人工验收，不提前落V15或接入自动回退、管理UI和第三方脚本；不自动提交或重打安装包。后续V15仅新增插件注册/版本表、保留V1–V14。父目录与仓库两份AGENTS/SUMMARY同步；完整原有功能和7.32正式发布记录保留。

## 附录：迁移前的历史归档（个人工作台）

> 以下保留迁移前的音乐 UI 和安装包记录；不是 P0/P1 改动后的发布验证。历史“下一步建议”不代表当前任务优先级，P2 已实施，后续候选以上方当前记录为准。

---

## 一、项目概述

| 项目 | 说明 |
| --- | --- |
| **项目名称** | 个人工作台（`workbench-tauri`） |
| **产品标识** | `com.personal.workbench`（版本 `0.1.0`） |
| **技术栈** | Tauri v2 + React 19 + TypeScript 6 + Vite 8（前端）；Rust（后端） |
| **数据层** | `tauri-plugin-sql`（SQLite 本地库） |
| **核心目标** | 打造一个集「日程 / 待办 / 资金 / 复盘 / 任务计划」于一体的个人效率工作台，并内置可交互的桌面宠物「鲸鱼娘 AI Agent」、应用启动器与多源音乐播放器 |

### 定位

- **主界面**：悬浮岛式多级侧边栏 + 卡片式内容区，支持亮/暗主题。
- **AI 助手**：鲸鱼娘 Agent（对话页 + 桌面浮宠，含待机动画、动作点播、右键菜单），底层调用 DeepSeek API。
- **效率模块**：今日、日程（节假日/调休/纪念日）、待办、资金、任务计划、复盘。
- **增强能力**：本地应用秒开（直启 exe，优先本地客户端）、多源在线/本地音乐播放器（网易云 + 酷狗，支持 cookie 账号登录）。

### 关键依赖（Rust 侧）

`tauri`、`tauri-plugin-sql`（sqlite）、`tauri-plugin-notification`、`tauri-plugin-opener`、`reqwest`、`serde`/`serde_json`、`lnk`（解析快捷方式）、`md5`（酷狗直链签名）、`indexmap`。

---

## 二、已完成优化项

以下为最近一轮（音乐播放器 UI 收尾）的四个重点优化，均已完成并打包验证。

### 2.1 面板互斥逻辑

**问题**：搜索结果、我的歌单、播放队列三个浮层可同时展开，导致 UI 多处重叠、混乱。

**方案**：三者改为互斥——打开任意一个面板时，自动关闭另外两个。

| 面板 | 行为 |
| --- | --- |
| 搜索结果 | 打开时关闭「我的歌单」「播放队列」 |
| 我的歌单 | 打开时关闭「搜索结果」「播放队列」 |
| 播放队列 | 打开时关闭「搜索结果」「我的歌单」 |

### 2.2 歌词回弹机制

**问题**：歌曲前奏（介绍制作人员等）期间，用户向下拖动歌词会被自动跟滚强制回弹。

**方案**：歌词自动滚动加入「用户滚动保护」——用户滚轮或按住歌词区拖动后，自动跟滚**暂停 2.5 秒**，期间可自由翻阅；停止操作后自动恢复跟随；前奏无有效歌词行时不再强制跳回顶部。

| 参数 | 值 |
| --- | --- |
| 保护触发事件 | `onWheel`、`onPointerDown` |
| 保护时长 | **2.5 秒**（`holdRef = Date.now() + 2500`） |
| 恢复机制 | 超时后自动恢复跟随当前行 |

### 2.3 全屏歌词样式调整

**问题**：全屏模式下歌名/作者位置与普通模式不一致，歌词区偏小。

**方案**：全屏歌名/作者改用与普通模式完全相同的样式；歌词区加宽加高、字号增大。

| 参数 | 调整前 | 调整后 |
| --- | --- | --- |
| 歌词区宽度 | 44% | **54%** |
| 歌词区高度 | 74% | **82%** |
| 大歌词字号 | 19px | **21px** |
| 当前句字号 | 24px | **28px** |
| 歌名/作者样式 | 独立悬浮样式 | 与普通模式一致 |

### 2.4 进度条位置调整

**问题**：底部液态玻璃进度岛位置偏高。

**方案**：下移进度岛，增大底部边距。

| 参数 | 调整前 | 调整后 |
| --- | --- | --- |
| 进度岛下边距 | 22px | **40px** |

> 进度岛样式：居中胶囊（`max-width:760px`、`border-radius:999px`、`backdrop-filter:blur(30px) saturate(180%)` 液态玻璃 + 内侧高光 + 外投影）。

---

## 三、构建与打包情况

| 项目 | 内容 |
| --- | --- |
| **安装包名称** | `workbench-tauri_0.1.0_x64-setup.exe`（NSIS） |
| **安装包大小** | **33.4 MiB**（34,985,068 字节） |
| **构建命令** | `npm run tauri build` |
| **构建耗时** | 约 6–8 分钟（Rust release 编译 + makensis 打包） |
| **构建配置** | `beforeBuildCommand` 已置空（前端 `dist` 手动 `npm run build` 预构建后，Tauri 直接打包，绕开 vite/rolldown 偶发失败） |
| **产物路径** | `workbench-tauri/src-tauri/target/release/bundle/nsis/` |

### 验证路径

1. 侧栏「音乐播放器」→「打开播放器」。
2. 点「我的歌单」：面板应在顶部居中、不被左缘裁切。
3. 搜索歌曲：结果面板打开时「我的歌单」自动收起。
4. 全屏模式拖动歌词：2.5 秒内不回弹；歌名位置、歌词大小符合预期。
5. 观察进度岛位置：普通/全屏模式均已下移。

---

## 四、当前遗留问题与下一步优化建议

### 4.1 已知遗留问题

| 问题 | 说明 | 优先级 |
| --- | --- | --- |
| 酷狗直链不稳定 | 官方持续封锁免费直链接口，目前靠「跨源回退」（网易云同名匹配）兜底，非完全原生直链 | 中 |
| VIP 歌曲依赖 cookie | 网易云 VIP 需用户手动粘贴 `MUSIC_U`，过期需重取，暂无扫码/账号密码登录 | 中 |
| 本地曲库不持久 | 本地音乐为会话内 blob 播放，重启后不记忆曲库 | 低 |
| 音乐源有限 | 仅网易云 + 酷狗，QQ/咪咕等未接入 | 低 |

### 4.2 下一步优化建议

| 方向 | 说明 | 建议优先级 |
| --- | --- | --- |
| 音乐源扩展 | 接入咪咕等开放接口更稳的源，减少对酷狗直链的依赖 | 高 |
| 账号体系升级 | 网易云/酷狗扫码或账号密码登录，替代手动 cookie | 高 |
| 本地曲库持久化 | 用 `tauri-plugin-dialog` 选文件夹 + 索引扫描，跨会话记忆 | 中 |
| 性能优化 | 歌词 DOM 虚拟化（长歌词列表）、封面懒加载、面板渲染节流 | 中 |
| 打包自动化 | 修复或彻底移除 vite/rolldown 偶发失败，接入 CI 自动打包签名 | 中 |
| 桌面独立宠物 | 已具备窗口化基础，可推进「独立桌面窗口」形态 | 低 |

---

*以上参数属于迁移归档快照；当前工作进展和验证边界以上方交接记录为准。*


## 7.40 LX 第二阶段续接：Supervisor、V15、HTTP Broker（2026-10-13）

用户已授权立即实施本步，覆盖7.39的等待边界。HEAD 8da477c起点、325前端/208 Rust；新检查点`.codex-checkpoints/lx-supervisor-20261013/`含完整bundle及SQLite一致性备份。

完成Windows Job的挂起后配置/启动、192MiB和10%CPU/单进程限额、最多两个Worker、专用监管线程、私有管道、取消/强杀/回收；主进程不运行JS或加入Job。V15建立注册/版本及SHA-256文件引用，同源版本外键、事务切换、旧版本保留和加载哈希验证，V1–V14不变。受控Broker独立HTTP Client、精确域名、检查后直接连接的公共DNS地址、逐跳复查、HTTPS443/GET、3秒/3跳/256KiB/8请求限制；无账号、任意头、代理或自动解压。

已接通lx_import_source、lx_list_sources和显式诊断lx_test_source/cancel_request；导入默认禁用不自动执行。最小lx.request(url) Promise桥已实现，完整LX生命周期、四个业务IPC的search/play映射和管理UI仍后续，不将基础设施当作全部LX兼容。没有改动四源播放/导航/全局单Audio契约。

验证：325前端、220 Rust（原194+准入14+本轮12）、前后端构建、严格Clippy通过。真实Job/原生异常/内存/禁止子进程/取消/Drop/并发、SQLite失败回滚/重开/哈希及Broker重定向/超限/超时均覆盖。首次旧V13测试删除临时DB遇Win32 32，原断言保持，最终完整复测通过；证据日志保留。

原生dev与IPC专项结果见docs/LX_PHASE2.md。Job不是AppContainer或漏洞防逃逸保证；真实本地/网易云播放持续性仍须用户人工验收。未自动提交或生成新安装包。根目录和仓库AGENTS/PROJECT_SUMMARY已同步；所有此前完成的项目能力及原P4.5正式发布记录保持。

本轮原生补记：npm run tauri dev 已保留可见“个人工作台”窗口；真实 IPC 导入/列表/执行/SSRF拦截/取消通过，8次UI探针最大6ms，Audio/src/队列/暂停位置保持。初始播放器空闲，不声称真实播放已验收；临时注册记录已清理。详见本轮 native-smoke.json、database-check.json 和 docs/LX_PHASE2.md。

## 7.41 LX 兼容层与业务 IPC（2026-10-13；2026-10-14续接交付）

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

## 7.42 LX 初始化超时诊断与独立预算（2026-10-14）

- 针对社区 3.js 检查并启用超时，修改前保留 HEAD、完整工作区补丁、未跟踪文件和父目录文档，检查点为 `.codex-checkpoints/lx-init-timeout-20261014/`。本轮不改 SQLite/迁移/账号/用户音源文件；实际 3.js 为 10595 字节，其元数据自校验静态计算匹配，不把超时直接归因于文件大小。
- Probe 独立预算从 5 秒调为 15 秒；搜索/解析仍为 5 秒，Broker 每请求仍最多 3 秒，Job/堆/栈/并发/白名单限制不变。Probe 截止返回 init_timeout；UI 显示“插件初始化超时，可能是脚本过大或包含复杂的同步网络请求”，失败不提交启用状态。
- Worker 以固定枚举、每阶段一次的诊断帧传回主进程，记录 Runtime/兼容层/脚本求值/等待 inited/初始化完成耗时；主进程记录 HTTP 序号、耗时、固定结果码和状态码。脚本求值包括解析及同步执行，不冒充纯解析耗时；不输出脚本、URL、请求头/body/密钥。Worker stderr 仍是协议管道，不允许直接打印日志。
- 修复引擎强制严格模式与普通 LX 脚本赋值语义不兼容；用户脚本自行选择 use strict，兼容层仍严格模式。未改写第三方脚本、自校验或放宽宿主能力。
- 完整前端336项、Rust235项（207库+10兼容+14准入+4监管）、严格Clippy、两端构建通过，既有MSVC linker提示保留。新增真实进程用例覆盖5.5秒初始化成功/解析仍5秒、15秒死循环回收与后续成功、及时取消、严格模式及元数据；新增UI超时提示与禁用保留测试。日志在本轮检查点目录。
- 开发版按用户要求重启供复测；未代替用户声称社区3.js已兼容或在线播放已通过，实际停留阶段以新的tauri-dev.err.log为准。未提交/打包。

## 7.43 LX JS 错误详情与极简 MP3 测试（2026-10-14）

- 用户要求为 resolve 的 script_error 增加 JS name/message/stack，并提供公开 MP3 测试音源。修改前检查点为 `.codex-checkpoints/lx-js-errors-20261014/`，包含 HEAD、工作区补丁、未跟踪文件和父目录文档；无数据库/迁移修改。
- 兼容层同步异常、异步 Promise 拒绝、JSON body 解析错误都经私有 JsError 帧传回 Supervisor；每执行最多一次，字段限长，固定 lx-source.js 文件名保留行列。开发终端 JSON 转义并对常见凭证/URL/长 token 做启发式脱敏；不保证任意自定义文本完全无敏感信息。发布版不打印详情，业务 IPC 仍保留 init_error/script_error 等固定码。修正 token: 脱敏误遮蔽 JSON unexpected token 的问题。
- `examples/lx/test.js` 忽略歌曲参数固定返回 SoundHelix-Song-1.mp3，白名单只需 www.soundhelix.com；同目录 README 给出本地导入/启用/默认 JSON 试听/seek 步骤。不预装、不自动启用用户源、不改播放状态；真实听感由用户复测。
- 公开地址在本轮 HEAD 返回 200 audio/mpeg；字节0–127请求返回206、Content-Range正确。这是直接上游可达性测试，不冒充实际应用已出声。真实Worker测试已验证该文件的Probe和不同musicInfo解析均返回相同地址，媒体仍经原Broker白名单/DNS及loopback代理。
- 前端339项全部用例验证通过（首次338通过/原releaseGate临时目录EPERM失败；保持断言单独复测2项通过），前端构建通过。Rust238项完整回归（208库+12兼容+14准入+4监管）通过；最终脱敏调整单测通过，严格Clippy通过。新增覆盖同步TypeError/JSON SyntaxError/异步RangeError、异常getter失败、日志一次/限长/脱敏/控制符、极简音源忽略参数；真实日志证据见rust-tests.log。既有MSVC提示保留。
- Probe15秒/搜索解析5秒、HTTP3秒、Job/堆/栈/请求限额保持。开发版按用户要求重启供抓日志；最新日志目录同本轮检查点。未提交/打包。

## 7.44 LX 播放域名与 Audio/SMTC 诊断修复（2026-10-14）

- 已确认test音源保存的V15白名单为[]，用户截图上方域名输入仅用于新导入，Worker成功后在媒体代理创建前domain_forbidden，Audio未收到URL；不是CORS问题。
- 列表返回真实allowed_domains，UI分开新导入与已有源的域名编辑。新增lx_set_source_domains：哈希复核、新版本事务/CAS、保留历史策略、停用并撤销旧Worker/媒体会话、重新检查启用。新增回归覆盖已保存域名显示、旧版本失败回滚及维持其它域名拒绝。
- 开发终端增加[lx-media]校验/代理就绪日志，前端[audio]记录src赋值、durationchange、MediaError code/reason/message及网络/就绪状态；脱敏URL，保持原6监听器及唯一Audio。domain_forbidden给出明确的保存域名操作指引。
- SMTC支持qqmusic/lx，LX封面不走系统网络取图；空id/title清空元数据，空artist/album规范为空字符串，同步失败不再Toast或无限重试，不阻塞Audio。
- 修改前检查点`.codex-checkpoints/lx-playback-20261014/`含代码补丁/未跟踪文件/父目录文档及SQLite一致性备份，integrity=ok。无迁移变更。343前端/239 Rust、严格Clippy、两端构建通过；旧V13临时DB清理首次Win32 32，原断言未改且完整复测通过。
- 原生复现test的空白名单拒绝，再按用户截图授权保存www.soundhelix.com并启用，保留原脚本哈希和历史版本。真实Worker→loopback代理Range206→原Audio解码成功：时长372.715秒、进度1.483秒、seek12后到13.136秒、同一个Audio。测试临时静音，结束暂停并恢复原muted；未宣称扬声器听感通过。
- npm run tauri dev最终窗口已保留；native-playback.json/tauri-final.err.log为证据。未提交/打包；本地和其它官方音源逻辑保持，父目录/仓库交接同步。

## 7.45 3.js resolve 异常定位与基础 Polyfill（2026-10-14）

- 用户明确授权本轮直接修改并重启开发版。修改前 HEAD 为2472886，工作区干净；父目录检查点 `.codex-checkpoints/lx-resolve-20261014/` 含 before.bundle、HEAD/状态和两份父目录交接文档。没有数据库/迁移/凭证/用户脚本修改，没有修改 Audio 或官方音乐源。
- 原版真实 Worker 对已导入3.js（10595字节）复现 TypeError: not a function，位置 lx-source.js:266:17，实际缺少 console.group。脚本在线musicUrl调用远端服务，未调用本地AES/Buffer/TextEncoder。修复group/groupCollapsed/groupEnd等常见console方法为无输出操作。
- 新增child-only polyfills.js：有界Buffer基础子集、UTF-8 TextEncoder/encodeInto/TextDecoder（fatal/BOM）、SHA-256/384/512摘要；保留MD5和原LX字节助手。单次字节上限256KiB及原Worker资源/时限保持，无新增依赖。AES/RSA、随机数及其它WebCrypto方法明确抛UnsupportedAPIError+具体API名称，不伪造加密结果；完整Buffer/流式TextDecoder未实现。
- 开发js_error包含operation、location、name、message、stack；命名兼容层文件便于区分，异步HTTP错误保留源脚本请求调用栈。拒绝请求头只打印名称不打印值，限长/脱敏/固定业务IPC码和发布版不打印详情保持。
- 原3.js修复后越过console.group并发起HTTP，当前明确阻塞为UnsupportedAPIError: Unsupported API: lx.request headers User-Agent, X-Request-Key (header_forbidden)。源脚本调用栈42:18→104:24→276:56；Broker原请求头/域名/DNS/重定向策略未放宽。这不代表解析或第三方在线播放已成功，下一适配点是这两个请求头及跨域转发策略。
- 346项前端和构建通过，最终诊断6项复测通过；LX集成34项（16兼容+14准入+4监管）串行全通过，新增本地原脚本opt-in诊断也显式通过，256KiB边界最终复测通过。Rust库全量209通过/1失败：既有V14测试在所有迁移/重开持久化断言完成后，tests.rs:138删除临时DB遇Win32 32，单独复测仍失败；未改断言或账号模块，不宣称全部Rust通过。此前高并发LX测试超时、原Job故障用例超时均保留日志，串行LX/Job专项已通过。严格Clippy、fmt检查、Rust构建通过，MSVC既有链接提示保留。
- npm run tauri dev已重新启动供用户复测；最终进程/窗口状态见本轮日志与dev-status.json。未提交/打包。根目录与仓库AGENTS/PROJECT_SUMMARY同步，详见docs/LX_COMPAT.md；原第三方脚本未复制进仓库。

## 7.46 LX 自定义请求头白名单与 V14 测试清理（2026-10-15）

- 用户明确授权允许必要请求头、拒绝凭证/Host头并记录安全日志、修复V14临时数据库清理和重启dev。起点640a59b、工作区干净；父目录检查点`.codex-checkpoints/lx-headers-20261014/`保留before.bundle、HEAD/状态及父目录文档。本轮跨日续接完成，没有修改用户数据库、账号、源脚本、域名策略或迁移SQL。
- Broker精确允许Accept/Content-Type/Referer/User-Agent/X-Request-Key，大小写不敏感；Cookie/Authorization/Host/Proxy-Authorization/Set-Cookie独立优先拒绝，其它未列入白名单的头也拒绝。保持8字段/每值2048字节，拒绝控制符注入和大小写重复字段；Host由HTTP客户端生成，插件无权覆盖。
- 每跳仍检查已授权域名及原HTTPS443/DNS公网策略。X-Request-Key同源跳转保留；跨源跳转永久移除X-Request-Key和Referer，即使跳回原域名也不恢复。跨域POST body旧拒绝保持。新增header_rejected/header_dropped固定字段日志，只显示已知头名/原因，不输出值、任意头名、URL或Key。
- 含禁止头的请求在联网前整体失败并返回header_forbidden，不静默删头后假装成功；其它合法并发请求继续，Worker可捕获该回调错误。compat.js同步允许列表，保留安全错误详情及原脚本调用栈。
- V14失败根因定位为测试归还池连接/SQLite后台关闭与Windows删除文件的竞态。仅将该磁盘测试限定单连接，并显式await PoolConnection.close等待SQLite worker退出，再关闭池、重开验证、关闭并删除；原迁移/持久化断言全部保留，新增文件删除断言。未修改迁移或账号业务，无忽略错误/固定sleep/无限重试。
- 346前端测试与构建通过；Rust212库测试全通过，会话中断后补跑35集成（17兼容+14准入+4监管）全通过，总247项。V14原用例连续5轮通过；最终Broker6项复核及严格Clippy通过。新增真实本地HTTP覆盖允许头送达、禁止头/注入/重复拒绝、非法请求不影响并发合法请求、同源/跨源/跳回/未授权重定向；真实Worker验证拒绝Cookie后合法头请求继续。来源真实音频URL与听感仍交由用户在dev验收。
- 交接继续同步父目录及仓库AGENTS/PROJECT_SUMMARY；接口策略见docs/LX_COMPAT.md，未提交/打包。最终构建和开发窗口状态另记于本节末尾。

最终收尾（2026-10-15）：严格Clippy与Rust构建通过，既有MSVC链接提示保留。npm run tauri dev已启动，个人工作台窗口Responding=True；dev-status.json、tauri-dev.out.log/tauri-dev.err.log为证据。累计346前端/247 Rust通过，真实3.js在线解析结果由用户复测。

## 7.47 3.js 域名诊断、console透传与媒体Referer（2026-10-15）

- 用户要求查看0:00无声的实际日志、打印resolve异常、透传3.js执行节点、为网易云媒体代理补Referer并重启dev。检查点`.codex-checkpoints/lx-console-20261015/`保留本轮前未提交补丁、HEAD/状态、父目录交接和旧终端证据，保留上轮请求头与V14清理修改。
- 旧dev实际多次resolve为script_error，Error/message=domain_forbidden，原脚本调用栈lx-source.js:42:18→104:24→276:56；尚未返回musicUrl，未进入新的代理音频请求。只读V15核对3.js授权为空或仅music.163.com，原API_URL实际为88.lxmusic.xn--fiqs8s。必须在当前源的运行域名明确授权实际服务并保存/重新启用；本轮未自动改域名、数据库或脚本。
- 开发console改为独立协议事件：operation/level/location/message，最多32条、每条512字符，JS/native/宿主均有界校验；保留执行文本与对象自身数字code/statusCode，不展开musicInfo/响应正文/请求头，不调用getter/toJSON。URL和常见凭证标记脱敏，宿主再脱敏和转义终端字符；发布版关闭。业务IPC固定错误码、原js_error的name/message/stack保留。
- Broker拒绝域名日志明确host/allowed_domains。新增仅原生媒体使用的open_media，在每跳通过原域名/HTTPS443/公网DNS校验后，对music.126.net/music.163.com及真正子域发送固定公开Referer=https://music.163.com/；跨到其它域不发送。不会新增目标授权，不读取Cookie/Authorization，不放宽插件自带Referer校验；脚本API请求不自动加此头。新增upstream_start/response/failed，显示host、方法、跳数、Range/Referer开关、HTTP状态或固定失败原因。
- npm test 348项与前端构建通过；cargo test --offline --locked -- --test-threads=1全通过：213库+18兼容+14准入+4监管=249项，13项既有opt-in忽略。新增/扩展真实本地HTTP验证Referer与Range送达、跨网易云CDN重新设置、跳到其它域移除、未授权CDN仍拒绝、脚本API不自动加Referer；1000条console不破坏Worker协议，日志脱敏/状态码/发布静默前端测试通过。严格Clippy与Rust构建通过，既有MSVC链接提示保留。
- 原版3.js的本机opt-in诊断额外通过：空策略、不联网，终端确实出现Handle Action(musicUrl)、source wy、quality 128k、musicInfo [object omitted]、请求开始、被拒绝域名、Error完整脱敏调用栈及最终script_error；real-source-diagnostic.log为证据。这是日志与拒绝路径验证，不是第三方在线解析成功或听感验收。
- npm run tauri dev用最终代码启动供用户复测；最终进程/窗口状态另存dev-status.json，日志tauri-dev.err.log/out.log。没有修改Audio/官方播放/迁移SQL，没有提交或打包。父目录与仓库AGENTS/PROJECT_SUMMARY同步，详见docs/LX_COMPAT.md最新节。

## 7.48 纯官方网易云测试音源与手填MUSIC_U（2026-10-16）

- 用户明确停止第三方3.js适配，要求仅官方接口的测试脚本、可手动填Cookie、按需加密库和测试方法。检查点`.codex-checkpoints/netease-official-20261016/`保存起点e113518的before.bundle和父目录交接；起点工作区干净。没有继续修改或调用第三方服务。
- 新增examples/lx/netease-official-test.js：仅官方music.163.com/api/song/enhance/player/url，POST表单ids/br=128000，wy/128k，probe无网络；校验数字songmid、HTTP/业务码、对应条目id/code、空URL、试听及真正网易云媒体域名，HTTP直链升级HTTPS仍经过Broker/媒体代理。只记录固定步骤、数字码和CDN域名。测试说明NETEASE_OFFICIAL_TEST.md含完整导入/授权/JSON/手填MUSIC_U/错误码/Range与出声验收步骤。
- 普通表单接口不调用AES/RSA/sign/WebCrypto，无需新增polyfills或第三方库；不得将空直链猜成缺加密库。本脚本不是完整weapi/eapi实现。匿名直接请求的HTTP与顶层code均200，所测样例歌曲item404无URL；不是播放成功，也不能断言填Cookie必能解决。
- 用户本次手填Cookie授权覆盖历史全面禁Cookie限制，仅增加精确POST https://music.163.com/api/song/enhance/player/url、无query/userinfo/fragment的单一MUSIC_U例外；需要目标域名已有授权，保持2048字节、头总数/重复头/CRLF与控制字符检查，禁止其它Cookie字段。任意重定向含同源307/308永久移除Cookie，CDN不带Cookie；Authorization/Host/Proxy-Authorization/Set-Cookie仍拒绝。日志仅固定头名与原因，无Cookie值。未读取宿主账号、未新增迁移或cookie jar。
- 仓库模板MUSIC_U保持空。用户应复制到个人目录手动填入值再导入，不在歌曲JSON填凭证。含凭证副本会按正常脚本保存到本机，不提交或分享；本轮未接触真实Cookie。已有3.js/域名/官方音乐源/唯一Audio均不改。
- 351前端测试与构建通过；Rust全量215库+18兼容+14准入+4监管=251通过，13个既有opt-in忽略。新增真实HTTP测试覆盖凭证仅送达精确接口、错误域名/路径/方法/附加Cookie/重复头/头注入拒绝、同源跳转剥离与跨域POST继续拒绝。真实Worker运行新脚本+本地HTTP+loopback Range206联调通过，确认Cookie只到API、CDN无Cookie且带Referer。该夹具不是线上歌曲出声证明。
- 严格Clippy首轮发现新增测试MutexGuard作用域跨await，已用明确词法作用域修复并保留原断言；最终链路专项、严格Clippy、Rust构建通过。既有MSVC链接提示保留。npm run tauri dev已启动，最终原生检查/窗口状态追加在本节末尾，证据位于本轮检查点。没有提交或打包，父目录与仓库交接同步。

最终原生检查（2026-10-16）：真实dev通过IPC临时导入空MUSIC_U模板，probe outcome=ok且无HTTP；wy/128k/songmid186016经真实Worker/Broker请求网易云官方接口，HTTP200、API code200、track code404，最终Error official_no_url_404，位置lx-source.js:38:95，resolve=script_error。尚无musicUrl/代理播放，不宣称账号或出声成功。临时诊断源已停用并按自己的ID事务清理，已有源/播放器不操作；无凭证脚本哈希文件按正常存储保留。native-official-result.json及tauri-dev.err.log记录证据。最终个人工作台窗口PID24124、Responding=True，dev-status.json已保存。

## 7.49 官方测试Cookie过滤与JSON歌曲ID修复（2026-10-16）

- 用户要求修复完整Cookie被official_music_u_only拒绝及official_invalid_songmid，并重启dev。检查点`.codex-checkpoints/netease-input-fix-20261016/`保留已有未提交补丁、交接、测试文件及私人源副本，前一轮工作保留。原本机示例实际填入完整Cookie，旧脚本又前置MUSIC_U=；没有将任何凭证值写入交接或测试。
- Broker返回校验过滤后的header Map供实际请求使用：原始Cookie最多8192字节，仅保留唯一非空MUSIC_U、输出最多2048字节，其它字段丢弃；重复/空值/控制字符/超限仍拒绝。保持精确官方播放POST接口/域名授权/公网DNS/重定向剥离和Authorization/Host等拒绝。header_sanitized只记录固定保留名和丢弃数量，不输出输入字段名或值。
- 测试脚本升1.1.0，支持原始MUSIC_U值、单字段或完整Cookie，发送前提取唯一字段，不再对完整Cookie盲目增加前缀。用户已填配置保存在本轮private目录的个人修正版及原版，仓库模板恢复空占位；新增空占位回归。含配置副本不提交/分享，后续日志及源码检查避免原样打印它。
- UI已有JSON.parse，无需修改表单逻辑；新增DOM回归确认{"songmid":"1430287528"}完整对象传至歌曲musicInfo。脚本增加有界提取，兼容对象、JSON字符串和误粘在songmid内的JSON对象，校验安全整数/数字串、拒绝无效输入。回归确认最终表单ids=[1430287528]，不将对象String化为ID。没有修改IPC字段白名单/单Audio。
- 355前端测试及构建通过；Rust216库+18兼容+14准入+4监管=252通过，既有13个opt-in忽略，严格Clippy与Rust构建通过。真实本地HTTP断言仅MUSIC_U到达服务器，无tracking/csrf，重定向仍移除；>2048的整串Cookie过滤后可发送、重复/空/注入/超限拒绝；真实Worker使用完整Cookie测试值的联调通过。MSVC既有链接提示保留。
- 已只读确认唯一启用的导入源与用户当前旧文件哈希匹配。dev启动后通过正常导入/启用IPC更新同一sourceId的新版本，保留名称、凭证配置和已保存域名，并用用户给出的1430287528做官方请求诊断；实际结果追加于下文。没有修改其它源或账号，没有提交/打包。父目录与仓库交接同步。

最终原生验证（2026-10-16）：已核验旧version并通过正常IPC更新唯一匹配的已导入官方测试音源，同一sourceId保留名称/手填配置/域名，旧版本留存，新版已启用。用户给出的1430287528通过ID校验；脚本先提取MUSIC_U，Broker记录header_sanitized（仅MUSIC_U，未打印值），HTTP请求outcome=ok/status200。官方顶层code200、歌曲条目code404，无URL；最终Error official_no_url_404，源位置lx-source.js:74:95，resolve仍为script_error。两个输入错误已排除，但不能据此认定账号有效或已能出声。未创建音频播放、未操作原Audio。native-result.json/tauri-dev.err.log和dev-status.json为证据，dev已重启并正常响应。

## 7.50 LX 音源删除与受控脚本清理（2026-10-16）

- 用户明确授权增加删除按钮、二次确认、lx_remove_source、V15注册/版本永久删除、受控脚本清理和启用源安全停用，并要求测试与dev验收。修改前检查点`.codex-checkpoints/lx-remove-20261016/`保存HEAD、已有未提交补丁、未跟踪文件和交接，前两轮官方测试改动保留。没有批量删除用户积累的旧源，由用户在界面选择。
- 新增lx_remove_source({id,expectedVersion?})，RegistryLock覆盖版本复核、先停用、运行代际/能力失效、媒体会话撤销、Worker取消并等待回收和后续删除；2秒仍未回收返回source_stop_timeout并保留注册记录。删除不依赖读取脚本，缺失/损坏文件不会阻止删除注册项。V15两表事务删除该源和所有历史版本，V1–V15 SQL不改。
- 哈希脚本只清理app_data/lx-sources内不再被任何源版本引用的文件；共享历史引用保留，原始导入文件不删除。固定UUID/哈希构造路径，拒绝链接/reparse/目录，不递归清理。数据库提交前保存只含哈希的remove-UUID.json清单，事务失败不删文件；提交后清理失败明确返回cleanup_pending并保留重试清单。重新打开管理面板每次重试最多64份已提交删除的清单，注册仍存在的清单绝不自动删除。
- 前端确认显示名称和不可撤销/停止试听提示；提交期间禁用操作且无假取消，成功后移除列表选择/结果及该插件队列。player.removeLxSource仅停止目标插件正在播放/解析的音频，不自动切歌、不重建Audio；其他插件/官方/本地播放保持。文件清理失败有独立重试按钮，提交失败刷新真实停用状态但不假报删除成功，面板卸载后成功提交仍处理播放器清理。
- 新增前端确认/取消/提交/失败/重试/卸载与播放器隔离回归；Rust覆盖全版本/共享历史引用/CAS/回滚/缺失文件/目录拒绝/Windows文件占用/重试恢复和真实Worker隔离回收。原生脚本scripts/lx-remove-native-smoke.mjs只创建删除自身fixture，检查真实IPC、数据库记录、哈希文件、媒体租约、Worker与现有状态保持。最终测试和dev结果追加于下文。

最终验证（2026-10-16）：前端364项全通过，npm run build通过；Rust全量中220库/18兼容/14准入通过，新增监管夹具曾因缺少合法inited及request handler失败，补齐测试夹具后5项监管完整复测通过，合计257项通过、13项既有opt-in忽略。严格Clippy与Rust构建通过，保留原MSVC链接提示。日志位于本轮检查点，初次错误日志保留，不以删除断言规避失败。

npm run tauri dev已启动；scripts/lx-remove-native-smoke.mjs通过真实IPC创建同哈希两个临时源及新增版本，启用后创建媒体租约和死循环resolve，再调用删除。确认Worker取消、旧媒体URL HEAD返回404、SQL两表目标记录均0、独占脚本删除/共享脚本保留/最后引用删除后清理、重复删除安全。原有全部音源列表与单Audio/src/暂停状态/五源队列比较不变；临时fixture全部通过新删除IPC清理。证据native-remove.json、native-remove.log、tauri-dev.err.log及dev-status.json；真实界面交互仍供用户人工验收。未提交或打包，父目录与仓库交接同步。

## 7.51 P5.0 本地曲库与网易云官方通道（2026-10-17）

- 最新用户指令为继续完成全部四项任务，覆盖中途“任务二前停止”；本轮实现范围见docs/P5_LOCAL.md。修改前工作区干净，检查点WORKBENCH_ROOT\.codex-checkpoints\p5-local-20261017保存before.bundle；迁移前数据库另保存在private/before-v17.db，私有文件不提交或分享。
- 删除酷狗/QQ音乐/LX前后端解析模块、注册命令、UI、专项测试和rquickjs依赖。只保留local/netease类型、队列和账号配置；独立应用启动器网站快捷方式继续保留。历史V1–V15 SQL逐一比较无变化，追加用户指定V17（此前无V16）。V17删除两张插件注册表；旧来源歌单/歌词在读取时白名单过滤，先过滤再解析快照，不影响本地及网易云记录。
- 新增library_pick_files/library_import_files，多选及常驻主窗口原生拖拽导入，单批最多5000文件，不触发全目录音频扫描。MP3/FLAC/OGG原样播放；加密扩展名在打开前跳过并返回指定友好提示。Lofty提取Ogg标签/内嵌picture，同名LRC自动关联，新封面最大500px JPEG，旧PNG兼容；真实事务/取消/去重/文件授权保持。
- 曲库右键增加仅移除索引；歌单详情增加可搜索/跨搜索勾选/分页的批量添加弹窗。M3U新增文件夹选择入口，无M3U时明确Toast。网易云官方免费请求保留，无直链返回audio_url_present=false并显示普通提示；删除第三方与outer URL解析回退。全局唯一Audio、媒体代际、暂停恢复及账号落盘契约保持。
- 最终前端33文件313项、Rust160项全通过，4项既有opt-in默认忽略；另显式运行真实Edge媒体代理Audio测试1项通过（进度/暂停/7秒seek/恢复）。npm run build、cargo fmt --check、严格cargo clippy --offline --locked --all-targets -- -D warnings及cargo build --offline --locked通过。Clippy首轮发现删除音源后的单元素循环，已修复并通过复查与相关SMTC测试；保留既有MSVC链接器提示。最初前端releaseGate因并发编译超时，最终双worker全量运行通过，未削弱断言。
- npm run tauri dev已启动，最终主窗口PID3676、Responding=True。真实用户库V17 success=1，两张LX表不存在，integrity_check=ok、foreign_key_check=0；启动前已本机备份。scripts/p5-native-smoke.mjs通过真实IPC导入3个合成文件并跳过1个加密扩展名，批量歌单3项；三格式均真实WebView播放、asset Range206、暂停/seek/恢复且同一Audio，最后删除测试自身记录/临时歌单，原音频保留。
- 原生界面自动检查因用户已打开播放器/弹窗而停止，未强制点击、关闭或重置用户界面；无新界面人工验收结论。资源管理器实际拖拽、亮暗主题外观及真实账号歌曲体验待用户验收；拖拽监听和UI流程有DOM回归。dev日志曾出现ResizeObserver loop提示，未在用户操作中继续自动干预，不能宣称日志完全无错误。只读确认当前运行UI仅有网易云/本地曲库/我的歌单/账号四个标签。
- 证据：frontend-tests-final.log、frontend-build-final.log、rust-tests-final.log、clippy-final.log、rust-build-final.log、media-browser-final.log、native-smoke.log、migration-check.json及tauri-dev日志，均位于本轮检查点。没有提交或打包；父目录和仓库AGENTS.md/PROJECT_SUMMARY.md同步。本机用户源脚本原文件保留，插件系统不再加载它们。

## 7.52 本地歌词实时读取与缺失封面恢复（2026-10-17）

- 用户明确授权修复本地歌词/封面并启动dev；修改前HEAD为3ea5cdde50f3fcb059785d44d1c63c175fa5caa2，检查点`.codex-checkpoints/local-lyrics-cover-20261017`保存before.bundle。私人数据库备份仅在该目录private中，不提交或分享。
- Rust每次library_lyric重新扫描音频同级LRC，旧lyric_path不阻止新文件发现；前端MusicService先读本地，再考虑手动绑定/在线缓存。精确/去标点/歌手标题互换/元数据标题/重复标题匹配保留版本文本和歧义拒绝，同歌手不同歌曲不得互配。UTF-8/GBK及UTF-16 BOM支持保留，无外挂/空外挂再读Lofty Lyrics和UnsyncLyrics（MP3 USLT）。无时间戳歌词显示原文，重新加载按钮保留。
- library_resolve_cover新增可选refreshMissing，播放器传true，缺失索引/缓存时补读内嵌图片并存最大500px JPEG；手动封面及普通列表读保持原契约。封面持久化在mutation锁下提交，失败清理自身暂存；单例Audio/取消/迟到过滤/暂停保持。普通/全屏/窄屏唱片尺寸约增加25%。
- 前端315项、Rust163项通过，4项既有opt-in忽略；npm run build、cargo fmt --check、严格Clippy及cargo build全部通过，既有MSVC链接器提示保留。新增MP3/FLAC/OGG真实标签夹具验证USLT/Vorbis、GBK外挂动态修改/移除、旧提示失效、封面补提取/缓存重建/500px限制以及原音频字节不变。独立Edge组件布局在两种主题、普通/全屏、1280x840及960x640共8组检查无越界或歌词重叠；不是原生完整界面人工验收。
- 用户确认实际文件已移到D:\BaiduNetdiskDownload\音乐。正常多文件导入确认三首已存在（duplicate=3），未新增/删除用户记录；《我爱你》沿用新目录已有的“我爱你 - 曾沛慈_kgg-dec.flac”，同曲重复文件跳过。真实IPC读取两版《想见你》和《我爱你》的歌词均available（3205/1335/1994字符），封面均500x500，读取前后原音频SHA-256不变，原Audio/src/暂停保持。八三夭音频与LRC的歌手/标题顺序相反已实际匹配。旧目录失效记录仍保留，不自动重写歌单引用。
- 真实IPC合成夹具验证重复标题+GBK、磁盘改成UTF-8后不重导入即返回新内容；测试自身索引已清理。native-samples.json、native-live.log、visual.log、完整测试/构建日志保存在本轮检查点；不保存用户歌词正文到日志。npm run tauri dev已重启并保持运行，供用户验收；未提交、未打包，父目录交接同步。

## 7.53 本地曲库布局、交互与全局视觉对齐（2026-10-18）

用户已确认四项任务及文字位置、字号、颜色、色差的视觉对齐范围。修改前HEAD为a61d1f52ff5803c5a0942cebde255b4bf8a139e5，完整可恢复检查点位于`.codex-checkpoints/visual-alignment-20261017`，before.bundle校验通过。实现与验证明细见docs/VISUAL_ALIGNMENT.md及AGENTS.md第六十二节。

本地曲库独立布局将歌名/歌手放在右侧歌词上方，唱片按舞台实际高度适配；网易云和全屏歌曲信息位置保留。目录默认折叠为文件夹数量，展开可管理和独立滚动；歌曲区扩展到剩余空间，固定工具栏/列名/分页，统一行高和操作列，搜索/换页回顶。

玻璃位移图保持DPR和像素一致，批量填充无折射中心并仅计算边缘；增加12项/4MiB有界PNG缓存，关闭仍释放SVG。播放器memo和稳定回调减少切页重绘，高度观察更新合并到动画帧。交替旧/新算法的局部CPU微基准为24.8→18.1ms、42.8→30.5ms、29.5→19.8ms；切页采样有波动，不能换算为整体流畅度百分比。

全局视觉检查覆盖页头/卡片/正文/说明文字的位置、字号层级、颜色和对比度，补齐今日卡片间距，修正日历及双主题按钮/边框；自定义背景下歌曲信息与歌词操作保持清晰。原透明材质和财务语义配色保留。

前端319项全通过，后续43项相关回归通过；Rust163项通过、4项既有opt-in忽略；前端构建、严格Clippy及Rust构建通过，保留原MSVC提示。隔离Edge使用340首/8目录合成数据验证四尺寸、双主题、默认/合成背景、目录/分页/搜索/对比度/网易云隔离，并留存八个主页面双主题截图。原生实际背景/曲库验证唱片完整、歌曲区约272px，折叠前后Audio/src/队列/暂停/位置保持；启动未播放歌曲，连续出声及实际鼠标手感待用户验收。开发版保留，未提交或打包，父目录与仓库文档同步。

## 7.54 网易云账号节点面板与官方扫码窗口（2026-10-19）

用户批准后先保存检查点 `.codex-checkpoints/netease-login-20261018`，before.bundle校验通过，起点e021214b295a31bd0ca68c8ea41f5e84e012be44。按顺序完成React面板与后端WebView；实现及验收详见docs/NETEASE_LOGIN.md、AGENTS.md第六十三节。

账号页升级为亮暗适配的双栏毛玻璃Portal：网易云节点及其他平台占位、可关闭连线、官方窗口按钮、等待/保存成功状态、手动Cookie输入/保存/重验/清除。窄屏内部滚动与键盘焦点管理保留，其他音乐来源仅视觉占位。

独立800×600隐私WebView加载官方地址，Rust工作线程读取cookies_for_url中的HttpOnly MUSIC_U。先SQLite成功落盘，再关闭窗口并发送不含Cookie的状态事件。手动保存、取消、超时及迟到结果按会话隔离；在线验证独立、revision/CAS契约保持。前端统一失效旧账号缓存与搜索/歌单请求，保持唯一Audio和播放意图。无可靠账号等级信息时不展示VIP。

前端324项全量与最终账号9项回归通过；Rust167项通过、4项既有opt-in忽略；两端构建和严格Clippy通过。独立原生smoke验证生产登录模块、真实WebView2/HttpOnly读回、内存SQLite保存、自动关闭、取消、重复聚焦、失败及权限隔离；合成Cookie不代表真实账号登录验收。浏览器双主题三尺寸及等待/成功状态检查无pageerror。开发版已启动且响应，检测到用户已打开账号面板后停止自动点击，真实扫码由用户最终验收。未提交、未打包，父目录交接同步。
## 7.55 网易云断流恢复与精确错误提示（2026-10-19）

用户确认账号登录正常，新增播放修复授权。检查点 `.codex-checkpoints/netease-recovery-20261019`、起点7c03dd7cad541568aebb256f89fe36c4410ae516。player增加限次error/stalled/waiting官方地址重取、metadata后保留seek和最新暂停意图，保持唯一Audio/歌词/队列；Rust明确每跳UA/Referer并保留Range、凭证隔离和脱敏失败诊断。API日志补歌曲ID、code、fee、试听等字段；没有地址显示获取失败，仅明确版权消息显示暂无版权。

前端333/Rust170通过（另4项既有忽略）、严格Clippy及两端构建通过。独立Edge真实HTTP音频截断与持续停滞均只重取一次并从约69秒续播。原日志已确认69.271秒网络读取失败，但尚无证据证明签名过期；早期真实搜索两次超时，最终1422开发版已确认第1/5首1403215687/2015070228为API200、有URL、fee=1/payed=1，但新地址CDN403；电视原声带1443886268为206/audio-mpeg。不是API404/无URL，403不能据此判无版权或过期，真实长时间连续播放仍待用户复测。dev保持运行，未提交/打包，详细实现、命令及验证限制见docs/NETEASE_PLAYBACK_RECOVERY.md，父目录交接同步。
最终启动使用检查点内临时配置覆盖为1422，保留占用1420的另一项目；生产配置不改，日志见dev-1422.out.log/dev-1422.err.log。

2026-10-19续接复核：播放器专项41项再次通过；隔离Edge截断流/持续停滞分别恢复至69.00246/69.012879秒，保持同一Audio且只重取一次。1422开发服务及原生窗口仍正常响应；本次未新增业务代码、未重跑全量构建，也未操作用户实际播放。最新已有日志仍显示指定曲目新地址CDN403，不认定无版权；真实歌曲长时间连续播放及听感仍待用户验收。详见docs/NETEASE_PLAYBACK_RECOVERY.md续接复核节。

## 7.56 网易云CDN 403客户端标识修复（2026-10-19）

用户继续授权修复并提供本机D:\Mineradio作参考。对照本地源码及相同账号/歌曲ID请求，确认原播放请求缺少桌面客户端上下文：原URL新鲜且API200，但CDN403；只为官方POST补`os=pc`即206和真实MP3，两个原ID1403215687/2015070228均成功。HTTP/HTTPS、Referer/Range、码率或仅换官方域名未解决；不宣称已获知网易云内部签名算法。

实现仅规范化playback_request的os字段，保留账号其他字段，SQLite内容和登录状态不改。继续原官方API/域名/128k，无新依赖/EAPI/第三方源/同曲替换，匿名无凭证，CDN不带Cookie，单Audio和限次恢复保持。新增重复/旧os覆盖回归，333前端/171 Rust及严格Clippy、fmt、两端构建通过（4项既有Rust忽略，MSVC提示保留）。检查点netease-cdn-403-20261019包含原bundle、未提交补丁及未跟踪文件。实际媒体代理/播放验证结果详见docs/NETEASE_CDN_CLIENT_CONTEXT.md，未提交/打包，交接父目录同步。

最终真实IPC代理完整读取两首原ID分别3,837,825/3,863,085字节，中段Range206；隔离Edge时长约239.79/241.37秒，暂停seek后从66秒播放越过72秒，末尾5秒播放正常ended且无Audio错误。主窗口Audio/src/暂停/索引保持，测试会话释放，开发版1422保留；完整连续听感仍供用户验收。

## 7.57 网易云搜索与歌手主页（2026-10-20）

按用户三项任务实施完整列表、同名歌手识别/热门曲预取和独立主页。单曲官方cloudsearch/pc提供封面/时长；新增三个歌手IPC，继续读取已有WebView登录保存的SQLite Cookie，复用共享HTTP和请求取消。搜索/主页共用OnlineSongList，支持500px封面、歌名/歌手/专辑/时长/VIP、播放/添加队列，空白关闭及搜索框/Enter展开；主页有圆形头像、渐变、简介、真实粉丝数、播放全部及返回，单例Audio保持。

真实原生IPC查询曾沛慈命中10763，取得50首热门歌曲和粉丝数，普通搜索30首；其中两首上游专辑名缺失显示未知专辑。隔离Edge使用真实公开元数据和生产组件验证1280×840/960×640双主题、50行、返回、独立滚动、控制栏避让及官方图片加载。头像使用CDN500px参数，从约18.8MB降至298KB；本地音乐/账号数据不变。

保留全部原测试，前端337/Rust173通过（4项既有忽略），前后端构建和严格Clippy通过。原生交互/听感仍待用户验收，开发版使用临时1422配置。检查点netease-artist-20261019保留实施前全部成果；详细接口、日志与验收步骤见docs/NETEASE_ARTISTS.md。未提交或打包，父目录交接同步。

## 7.58 音乐五模块商业化打磨（2026-10-20）

用户确认后按五模块顺序实施并逐模块验证：歌词工具迁移到本地编辑/前奏首句居中；弹窗和列表对齐；本地标题拼音/自然排序、标签+2秒容差版本感知高音质去重与会话错误状态；网易云完整歌单详情和选曲替换队列；官方/头部歌手权重与同名折叠。去重在事务内迁移UUID引用、歌单与歌词，保留手动编辑冲突和原始音频；继续单例Audio、请求取消与账号代际。新增歌词子弹窗搜索防冒泡保存父表单。

各阶段前端338→338→341→342→343，最终344通过；Rust177→178→179（4项既有忽略），严格Clippy/两端构建通过。最终单worker全量344项通过（acceptance-fix-tests.log）；此前默认/双worker超时及Toast兼容断言失败日志保留，Toast兼容已修复，未弱化测试。隔离Edge1280×840/960×640亮暗主题、标签输入/复选框/按钮中心及前奏居中验证通过；原生开发窗口已启动进入音乐页，随后用户物理Esc停止自动操作，未继续操控桌面。

开发版仍用临时1422配置，未改生产配置、未打包。真实重新扫描曲库、网易云完整歌单网络/出声和听感留给用户验收。检查点commercial-polish-20261020包含可恢复bundle、阶段测试日志、最终验证及截图；完整说明、限制和步骤见docs/COMMERCIAL_MUSIC_POLISH.md。父目录/仓库文档同步。

2026-10-21按新增截图修正：唱片去除被舞台裁切的外阴影；在线列表歌曲表头对准封面中心，歌手/专辑/操作居中，播放/添加使用等尺寸SVG；VIP亮暗均为金色。隔离Edge两尺寸两主题复验通过，最新构建记录acceptance-final-build.log；开发版重新启动于1422，未恢复原生输入自动化。

## 7.59 歌手主页与搜索连续滚动（2026-10-21）

用户录屏对比指出简介固定、歌曲仅在下方小区域滚动。歌手主页、搜索页及共享歌单详情已改为内容整体连续滚动，保留外层导航/关闭及吸顶表头。长简介展开/收起，矮窗口精简摘要；列对齐和金色VIP保持。全量344项测试通过，最后紧凑布局补跑歌手相关测试和构建通过；首次worker启动超时保留失败日志。Rust未变。隔离Edge1280×840/960×640亮暗三页面，顶部随滚轮移出、表头吸顶、末行完整可见、无嵌套纵向滚动/横向溢出及布局检查通过。开发版已热更新，真实交互待用户验收。日志截图在music-scroll-20261021，详细说明见docs/COMMERCIAL_MUSIC_POLISH.md。


## 7.60 酷狗官方在线接入（2026-10-21，播放验证与完整歌单未闭环）

用户已确认新增酷狗官方通道，按检查点→数据/播放/账号→歌手/歌单→视觉→验证实施。已接通官方歌曲、同名歌手与公开歌单搜索，最多100首按SingerId筛选的歌手匹配作品，共享搜索/歌手/歌单页面和单例Audio；独立官方登录窗口与SQLite先保存/独立验证契约保留，两平台会话隔离。原库结构已允许kugou，未修改历史迁移。

真实原生IPC曾沛慈50首、歌手7016、100首匹配作品、30个歌单通过；57首的8221451官网只返回30，UI明确不完整并禁用替换队列。两首原曲播放均要求官方安全验证，没有CDN206/歌词/完整出声通过结论；个人歌单同步及完整大歌单尚未实现。

Rust184项通过、4项既有忽略，严格Clippy/构建通过；前端最终日志frontend-final2.log及frontend-build-final.log。亮暗双尺寸20张隔离截图、列/图标中心、滚动/吸顶与控制栏避让通过；矮窗账号间距/状态对比度补正。酷狗路径真实合成Audio截断恢复约69秒通过，与官方实播严格分开。

开发版1422正常响应，未提交/打包。完整实现、接口来源、证据、精确未完成项及后续人工登录验证路径见docs/KUGOU_ONLINE.md；检查点kugou-online-20261021，父目录文档同步。

### 7.60.1 酷狗已登录但仍显示未验证修复（2026-10-21）

用户截图确认保存成功但固定unsupported导致状态无法更新。已接官网KgUser.AutoLogin会话校验，要求返回同账号且未过期的KuGoo会话，不执行JS；8秒/64KiB上限、不跟随重定向、不输出凭证。旧UNSUPPORTED_CAPABILITY按revision自动补验一次，保存先落盘与旧验证不可覆盖新会话的CAS契约保留。平台节点、官方登录提示、手动验证徽标和连线同步更新，重新打开面板保持正常状态。登录窗口直达官网二维码/手机登录页（640×520），修复首页按钮超出800px窗口；酷狗抽屉不再请求网易云个人歌单。

前端352项（38文件，双worker）/Rust185项（4既有忽略）、严格Clippy与两端构建通过。全并发10项超时日志保留；限制worker后全过，未延长超时或弱化断言。已验证状态亮暗双尺寸4张隔离截图通过。真实官方会话与原曲gj7i4a5正式地址/歌词/非试听及CDN206通过；重新启动原生软件后数据库自动变为verified/failure_code为空。完整大歌单与个人歌单同步仍未实现，原生长播/seek尚待人工验收。检查点中frontend-account-fix.log、rust-account-final.log、clippy-account-final.log、build-account-final.log及official-session-evidence.log为最终证据。


## 7.61 音乐账号和搜索结果品牌视觉（2026-10-21）

用户截图两项修正已实施：账号页去掉所有装饰节点/连线及开关，32px双栏间距；官方图标替换网易云/酷狗/QQ手绘占位，关闭按钮SVG中心对齐。网易云和酷狗搜索/公开歌单标题右侧增加对应品牌图标，固定22px和14px标题间距；保留列表列对齐、连续滚动和账号验证状态。素材来源详见public/brands/README.md，酷狗使用高清官网标志原图的CSS区域显示，避免16pxfavicon放大模糊。

352前端测试通过，构建通过（既有chunk体积提示保留）；两平台/两页面/亮暗/双尺寸共16张截图和中心坐标检查通过，实际查看代表性截图。后端未改，无需重新编译原生部分；开发版由Vite热更新。检查点music-brand-alignment-20261021保存修改前文件/补丁、tests.log、build.log、visual-results.json及截图。未打包。


## 7.62 品牌胶囊与右侧歌单平台页签（2026-10-22）

- 续接用户已确认的三项任务；搜索标题右侧改为官方图标与官方名称的一体胶囊。右侧“我的歌单”常驻本地/网易云/酷狗页签，与顶部播放源独立；酷狗页签直接浏览和搜索公开歌单，个人歌单同步仍未实现。
- 保留原歌单详情、取消、单Audio和部分歌单禁播契约；返回详情回到原侧栏平台。352前端测试、构建通过；两平台三场景亮暗双尺寸共24张隔离截图与坐标检查，代表截图已目视检查。
- 检查点online-platforms-20261022保存并验证before.bundle及未提交成果。本节点按用户要求在开始QQ实现前提交。后续QQ已获本次用户授权，须同样进入右侧歌单页签和共享胶囊/账号界面；不恢复LX或第三方解析。

## 7.63 QQ官方接入与右侧四平台歌单（2026-10-23）

- 用户已明确要求右侧歌单抽屉同本地/网易云方式增加酷狗和QQ；开始QQ前已按要求提交0688eb2，恢复材料为父目录.codex-checkpoints/online-platforms-20261022。
- 已接官方QQ搜索（受限时仅官方候选并提示）、精确同名歌手及50首作品、个人歌单、完整详情分页、歌词、正式播放与媒体代理；独立官方QQ/微信登录窗口、先保存后验证、共享品牌胶囊/账号视觉、单Audio/取消/分源队列保持。
- 原生真实验证：QQ账号verified；2个个人歌单及详情0/0、2/2；公开歌单106/106完整；曾沛慈4个搜索候选、50首歌手作品；原曲000rbvem3t8eDE歌词1019字符、正式地址和CDN206。原生243.74秒音频进度推进、暂停保持、暂停seek45秒和恢复通过，无媒体错误，同一个Audio。扬声器听感及长播仍待用户确认。
- 账号响应适配：GetLoginUserInfo当前不含uin，按成功RPC、info.retCode及完整登录资料验证；有身份字段时必须一致。匿名和无效会话真实对照code1000，不以昵称或HTTP200单独判断；旧UNSUPPORTED_CAPABILITY按revision补验一次，重启已变verified。
- 前端354项回归（首次发布门禁临时目录占用，原断言单独重跑通过）、Rust213通过/7忽略、严格Clippy和两端构建通过。保留MSVC linker_messages及chunk体积提示。36张亮暗双尺寸三平台截图和坐标检查通过，代表截图已查看。真实证据仅保存状态/计数/公共歌曲身份/媒体指标。
- 开发版1422保留；未生成新安装包。酷狗右侧页签目前为公开歌单，个人同步/完整大歌单仍有既有缺项；不恢复LX或第三方解析。详见docs/QQMUSIC_ONLINE.md，旧阶段禁止QQ描述已由本轮授权覆盖。

## 7.64 品牌胶囊配色与账号会员列（2026-10-23）

- 按用户两张标注截图实施：网易云红/酷狗蓝/QQ绿品牌胶囊；账号卡片固定图标、平台名、登录状态、会员徽标四列，登录状态移至名称右侧，原最右位置显示普通/VIP/SVIP/待确认。亮暗主题分别调文字对比度，保留整体玻璃风格和间距。
- 会员信息独立于账号验证；网易云读取官方profile.vipType，QQ读取官网SRFVipQuery_V2、以HugeVip区分SVIP，iSuperVip不误标超级会员。8秒预算/10分钟内存缓存、绑定账号revision，清除或验证失效中止旧查询。无数据库迁移、凭证日志或播放权限推断。
- 原生重启真实IPC：三个账号均verified；网易云VIP、QQ VIP；酷狗接口无可靠等级保持待确认，不能说普通或已完成酷狗等级识别。界面模拟截图含普通/SVIP/未知，仅用于状态覆盖。
- 前端原全量354项通过，新增会员状态用例所在文件5项复测通过，合计355项覆盖；构建通过。Rust215通过/7忽略、严格Clippy及构建通过，保留既有MSVC链接/前端chunk提示。36张三平台三场景亮暗双尺寸截图与新两列坐标/垂直中心/边界断言通过，代表截图已查看。
- 检查点music-membership-20261023记录修改前6a2fe77、检查日志、截图和只含枚举的native-results.json。开发版1422已重启；父目录和仓库交接同步。详见docs/MUSIC_MEMBERSHIP_VISUAL.md，未生成安装包。


## 7.65 顶部平台胶囊与酷狗会员补齐（2026-10-23）
- 顶部三个在线平台入口改胶囊圆角，未选中保持原中性色，选中按网易云红/酷狗蓝/QQ绿显示；键盘焦点及aria-pressed同步。VIP/SVIP徽标改柔和金色渐变、深色加粗文字，亮暗最小文字对比度5.14:1/5.31:1。
- 酷狗待确认根因是旧会员分派未实现酷狗查询，并非账号未登录。按官网vip_global.js接入独立只读recharge/roleinfo，双成功码及明确role才映射普通/VIP；音乐包/未知角色保持未知，不猜测SVIP。8秒/64KiB/拒绝跳转/账号revision隔离继续保持。
- 真实匿名和无效凭证对照均errno105/error_code20017；本机保存账号成功且role11。开发版重启真实IPC三账号均verified+vip，酷狗已正确返回VIP；不输出或保存凭证、原始个人响应。
- 前端全量354通过、1项首次超时；原文件6项单独复测全过，合计355项覆盖；Rust216通过/7忽略，严格Clippy及两端构建通过。36张三平台三场景亮暗双尺寸截图及选中色/中性色/圆角/金色/列对齐断言通过，代表截图已查看。保留既有MSVC和chunk提示。
- 检查点music-tabs-vip-20261023、修改前提交33a4292；细节见docs/MUSIC_MEMBERSHIP_VISUAL.md。此节覆盖上一节酷狗等级未知的限制；个人歌单/完整大歌单的既有缺项不变。开发版1422保留，未打包。


## 7.66 个人歌单、歌手资料与 QQ 搜索修复（2026-10-23）

- 按五项截图反馈修复：酷狗右侧改读个人云歌单，官方完整歌手简介接入；两平台允许 G.E.M. 等拉丁艺名前缀，邓紫棋可显示歌手卡片。QQ 搜索使用已保存会话，个人歌单兼容 picUrl 等封面字段。
- 酷狗官方 get_all_list/get_list_all_file 完整分页，校验身份/总数/页码/版本/重复条目，空歌单兼容 info=null；c1.kgimg.com 官方封面升级 HTTPS。云曲目稳定身份支持原曲播放、本地歌单和 M3U 往返。账号代际/取消/单 Audio 保持，不引入第三方播放解析。
- 最终真实 IPC：酷狗个人 8 个歌单 0/46/72/27/47/378/22/16 首全部完整，7 张非空封面实际加载；QQ 2 个歌单完整且2张封面加载。酷狗两关键词各50首、简介347/494字符、各100首匹配作品；QQ三关键词各30首，两位歌手各50首作品。个人歌单原曲 URL/歌词1942字符/CDN206通过，原 Audio/状态/队列保持；不等同听感与长播验收。
- 前端356全量通过，Rust220通过/7忽略，严格Clippy与两端构建通过。最终Cargo构建首次因开发实例占用exe失败，关闭测试实例后重跑通过；既有MSVC链接和前端chunk提示保留。24张亮暗双尺寸截图及4张展开简介滚动检查通过，代表截图已查看。
- 修改前6324ee6和before.bundle在music-catalog-fixes-20261023检查点；详细根因、证据和人工路径见docs/MUSIC_CATALOG_FIXES.md。此节覆盖历史酷狗个人歌单未实现描述；公开大歌单部分返回的既有限制仍保留。开发版1422重新打开，未打包。


## 7.67 本地歌单详情页面与添加入口（2026-10-24）

- 用户明确只改本地歌单：右侧选择歌单或完成M3U导入后进入播放器主区域，以网易云详情为视觉基线。固定返回导航和右上角本地歌单名称，封面/歌单信息/六列表格共用连续滚动，表头吸顶；添加歌曲在播放全部右侧，等高居中、间距12px。
- 新增LocalPlaylistPage和仅本地生效的CSS；LocalPlaylists保留原持久化、失败保留、失效项及分源播放行为。重命名/删除/M3U导入导出保留在更多操作；返回明确回到本地页签。在线页面、共享样式、播放器引擎及Rust未修改。
- 前端358项/39文件全量通过，构建通过（既有chunk提示保留）。新增主区域路由/返回/导入后跳转、单Audio、添加失败保留选择/成功刷新用例。两尺寸两主题16张详情加4张添加/滚动截图和几何断言通过，代表截图已查看。
- 原生窗口已有歌单4行、封面加载、导航名称匹配、按钮中心差<0.001px；添加弹窗100条首屏候选、取消和返回/重进通过，同一Audio/地址/暂停状态/队列保持。没有写入用户歌单，人工视觉验收仍由用户确认。
- 恢复点local-playlist-page-20261023/before.bundle，实施前提交1c72b49。开发版1422保留详情页，未打包；本轮只改前端，没有重复运行Rust检查。详见docs/LOCAL_PLAYLIST_PAGE.md。


## 7.68 歌单左侧抽屉与本地曲库舞台（2026-10-24）

- 本轮按三项截图反馈实施，恢复点为music-drawer-layout-20261024/before.bundle（已验证），修改前c3af1c5。
- MusicDrawer新增左右方向，普通/全屏“我的歌单”从左展开，播放队列仍在右侧，沿用互斥/关闭/Esc/焦点返回。舞台按方向避让；本地舞台最大960px居中、28–64px列间距并随可用宽度收缩；窄窗口保留浮层覆盖方式，曲库表格维持原布局。
- 删除酷狗顶部“搜歌单”入口及专用的不可达结果状态，个人歌单/详情、歌曲/歌手搜索和后端官方服务保持。
- 39文件358前端测试与构建通过，既有chunk提示保留。54张隔离截图覆盖三尺寸/三模式/三抽屉状态/两主题，几何断言/互斥/焦点/单Audio通过；12张真实WebView2自定义背景截图及同Audio/地址/暂停状态/队列保持通过，代表截图已查看。
- 仅前端改动，未重复Rust检查、未打包；没有写入用户曲库或歌单。原主题已恢复，开发版留在本地曲库供人工验收。详情及证据路径见docs/MUSIC_DRAWER_LAYOUT.md。本节覆盖历史“我的歌单在右侧”布局描述。


## 7.69 三平台会话维护与失效提示（2026-10-25）

- 用户扩展账号保持登录范围至酷狗、QQ和网易云。酷狗原AutoLogin丢弃新Cookie已修复，20017/20018明确要求登录；QQ官方窗口保留登录类型和对应OAuth白名单字段，加入QQ/微信官方续期尝试。网易云保留__csrf并接收验证成功响应里的新凭证。
- 原生每分钟检查到期：正常6小时、临时失败30分钟；明确NOT_LOGGED_IN停止自动重试。单平台任务、开始时间限频、revision条件和一次SQL原子写回，手动保存/清除后迟到响应不能覆盖，正常续期不重置媒体或队列。
- 失效显示“需登录/已保存 · 需重新登录”；临时网络失败保留“未验证”，旧saved事件不能掩盖失效。关闭账号面板仍更新状态；非空凭证先保存、验证独立契约保持。
- 363前端/39文件、228 Rust通过/7忽略、严格Clippy及两端构建通过；12张隔离亮暗双尺寸截图/溢出断言与6张原生三平台亮暗截图通过，代表截图已查看。既有MSVC/chunk提示保留。
- 真实三平台verified，网易云2/酷狗8/QQ2个歌单可读；酷狗及QQ微信登录的主凭证在SQLite中实际轮换，同Audio/地址/暂停/队列保持。用户已完成官方微信登录，音乐凭证模式get_access_token=0成功，JSON新凭证严格匹配账号并保留u64精度。QQ号码登录旧凭证续期返回10006，网易云refresh探测code400，两者原会话有效但尚未验证成功续期。多日保持未验收，不保证固定天数。
- 恢复点kugou-session-20261024/before.bundle、修改前753ebbf。详细实现、协议依据、证据与边界见docs/MUSIC_SESSION_MAINTENANCE.md。最新开发版1420已重新打开，重启后界面三平台均已登录/VIP。未打包，不修改平台账号安全设置。

## 7.70 全项目流畅度与动态背景优化（2026-10-25）

- 修改前工作区干净，基线90b5d6a、标签checkpoint/performance-before-20261025及performance-20261025/before.bundle已保存并验证。用户明确批准仅动态背景简化细微RGB色散；静态背景继续使用原效果。
- 八个业务页memo边界、日程/待办索引、资金/今日汇总缓存、搜索前40项截断、曲库搜索与排序缓存、歌词二分和在线歌曲行局部刷新已实现。保持页面布局、业务操作、原排序/搜索语义和单Audio。
- 动态照片/视频/GIF的导航及播放胶囊改一次折射，保留模糊/镜头微纹理/颜色/边框/按钮动画。主界面与播放器独立判断；静态/默认恢复RGB，视频暂停不切换材质，共享位移图缓存，不新增逐帧脚本。
- 372前端测试/40文件与构建通过；8组布局几何与修改前完全一致，业务亮暗、54个抽屉场景、动态背景开合/同视频节点/同Audio通过。隔离Edge两轮动态背景rAF 95分位42.4/54.5ms降为18.3/18.3ms；实际帧率/体感受设备与素材影响。
- 真实WebView2开发版1420已重新打开，两个导航滤镜均为一次折射、背景持续播放，隐藏播放器背景暂停。未修改Rust/CSS/账号/数据库或打包；长期体验待人工验收。详见docs/PERFORMANCE_OPTIMIZATION.md。

## 7.71 应用拖动与默认名称排序（2026-10-25）

- 用户要求两处应用列表可拖动并注意动效，后补充默认按汉字/英文首字母排列。现默认中文拼音与英文统一A–Z，分类内部和常用列表各自保存自定义顺序；标题圆箭头恢复各自默认排列。
- 整行鼠标拖动/触屏手柄/键盘上下移动、6px防误触、邻项让位/160ms归位、边缘自动滚动、Esc/失焦/关闭取消已实现。只在松手后保存wb_apps，失败恢复原顺序并提示，拖动尾随点击不启动应用。
- 单个活动rAF仅更新transform/滚动，起拖缓存几何、结束清理；保持现有动态背景单折射策略，不改播放器/账号/Rust/SQLite。增加tiny-pinyin固定依赖与512项名称键缓存；默认单字读音，无多音词语义识别。
- 386前端测试/41文件及构建通过；隔离Edge亮暗×1440/960宽、默认与合成动态背景拖动验证通过，含变高条目、刷新、恢复默认、键盘、失败回退和45项自动滚动。拖动期间0 React提交/0存储写入；默认背景rAF间隔95分位18.3–18.4ms，有限合成测试不代表全部实际素材性能。
- 修改前dc823f2、工作区干净，app-reorder-20261025/before.bundle已验证。现有1420开发服务保持，真实WebView2手感/触屏硬件待人工体验；未自动改个人偏好、未打包。详见docs/APP_SORTING.md。

## 7.72 全项目审计修复（2026-10-26）

- 用户已授权全部解决原审计 A01–A12、R1–R5；原审计与红测试检查点 2194791，恢复包 audit-fixes-20261026/before.bundle 已验证。修复映射及范围以 docs/PROJECT_AUDIT_FIXES_20261026.md 为准。
- 业务 JSON 备份包含账户/附件/ID，支持校验后恢复；旧导入数据先预览后事务修复。任务勾选串行与期望内容比较，保留 CRLF；删除父任务提升子任务，撤销保留身份/附件/关系。新增 V18 修复悬空/自身父引用，旧迁移不改。
- Agent 写入和审计、撤销和状态分别同事务，多项失败明确已完成内容。报告/纪念日失败保留；空应用列表不重置，损坏配置保留恢复副本。默认中文拼音/英文 A–Z 与两处独立拖动保持。
- 本地曲目合并更新媒体事件身份与加载中键，取消加载后可重试；日期/CSV 金额/iCal 全天与时区修复。Windows ShellExecute 替代 cmd，显式目标优先且保留快捷方式参数/目录。asset 完整 GET 上限 32 MiB，Range 1 MiB、四路读取；跨日和恢复事件刷新、空闲时段计算覆盖完整时长。
- 等价 CSS 重复块移除；Agent 领域逻辑拆分，LocalPlaylists 可读化，删除无调用 MyPlaylists/chat_with_tools；保留播放器单例、取消、既有功能和历史迁移。
- 430 前端/48 文件、232 Rust/7 忽略、严格 Clippy、前后端构建通过。npm audit 全依赖 0，Vite 8.3.5、undici 8.12.3、source-map-js 1.2.2；Cargo.lock 保留。既有 MSVC 链接提示和 Vite 大 chunk 提示未屏蔽。
- 亮暗双尺寸恢复/旧数据预览与拖动检查通过，八组播放器布局无溢出；隔离原生 40 MiB WAV、八路 Range、暂停/seek/合并后自然续播及 LNK 参数/工作目录通过。使用隔离数据库和合成媒体，不借个人凭证做测试；未重新验收三平台真实账号、多日续期或生成安装包。
- 最终静态与动态背景排序均通过亮暗双尺寸复测；视频确认播放，拖动期间 0 React 提交/0 存储写入。动态有限采样 P95 18.3–24.3ms，不作所有素材稳定帧率保证。脚本使用已有有效 WebM，生产背景实现未改。

## 7.73 Agent 模型与用量（2026-10-27）

- 用户授权模型自动更新、手动选择与思考强度、分周期 Token 图。基线 c45420d，agent-models-20261026/before.bundle 已验证。
- 默认 deepseek-flash 稳定别名，官方目录读取模型/模态/强度；保存失败或目录失败保留原设置。每轮工具流程固定选项，等待确认期间禁止切换；Pro 不接收含图片会话。
- SSE 保留并回传工具需要的 reasoning_content，截断工具调用不执行。采用官方输出预算默认值与10分钟生成超时，原取消/隔离不变；复盘生成共用模型偏好。
- Rust 在完成回答后持久化返回的 usage，连接测试与复盘也记账；前端不再重复写入。已有账本保留；统计含今天的7/30本地自然日及累计，缺失 usage/中断不估算，不等于平台账单。移除硬编码费用估算。
- 438前端/50文件、236 Rust/7忽略、严格Clippy与构建通过；最终前端使用maxWorkers=2，原断言及超时未放宽。亮暗双尺寸完整页/设置/抽屉12张截图和浏览器参数、持久化、图表检查通过。
- 原生Rust官方目录成功；Flash low 合成工具两次往返成功，API与SQLite均增加708 Token。未发送业务数据，Key不出Rust/官方请求；Pro及其他思考等级未分别付费实测。未打包；详见 docs/AGENT_MODELS_USAGE.md。
