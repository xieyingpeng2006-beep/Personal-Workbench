# 酷狗官方在线接入（2026-10-21）

> 2026-10-23 最新目录修复见 [MUSIC_CATALOG_FIXES.md](MUSIC_CATALOG_FIXES.md)：酷狗个人歌单与简介、两平台艺名匹配、QQ完整登录搜索及封面已补齐。以下历史个人歌单未实现/仅候选搜索描述不再代表当前登录后的状态。

用户已确认实施顺序：检查点与官方接口核验 → 搜索/播放/账号 → 歌手/歌单页面 → 视觉 → 验证及开发版。该授权允许重新增加酷狗官方通道；不恢复 QQ、LX、第三方解析或跨源替换。

## 当前实现

- 新增酷狗页签、独立搜索状态/播放队列/HMR 快照，复用 MusicService、RequestScope、共享 Rust HTTP Client、单例 Audio 与 loopback 媒体会话。限次断流恢复覆盖酷狗，未增加第二个播放引擎。
- 官方歌曲搜索返回封面、专辑、时长和费用标记；ID 使用官网 EMixSongID/encode_album_audio_id，保持来源+ID 身份，不能跨平台误高亮。
- 同名歌手按明确入驻认证、粉丝数和专辑数排序；默认显示首卡，其余可展开。主页共用 ArtistPage，以官方歌曲搜索结果中的 SingerId 精确筛选匹配作品，最多 100 首，明确标注。不是全作品目录，也不冒充官方热门榜；上游没有简介时显示缺省文案。
- “搜歌单”浏览公开歌单，点击仅进入详情，不启动播放。详情读取官网页面中的 JSON 数据，不执行网页脚本；仅在实际条数等于搜索返回总数时允许完整队列播放。部分清单显示返回数/总数并禁用播放和添加，避免部分清单冒充完整歌单。
- 酷狗账号节点可选择；独立官方隐私 WebView、主窗口 IPC 边界、HTTPS 导航限制、阻止新弹窗、后台 Cookie 读取、取消/超时/保存后关闭与事件代际沿用网易云模式。KuGoo/kg_mid/kg_dfid 仅本机保存；两平台登录管理器互不取消。登录入口已改为官网弹窗使用的 login-user.kugou.com/login/，直接显示扫码/手机登录；640×520、最小480×420。原800px首页窗口的登录按钮位于x=878，已实际复现并修复。
- 非空手动 Cookie 先 SQLite 保存 unverified，再独立调用官网 KgUser.AutoLogin 对应的 v1/autologin。只有官网返回同一账号、未过期且含令牌的 KuGoo Set-Cookie 才确认 verified；HTTP200/空白响应/仅有用户ID均不算成功。不执行响应脚本，不推断会员，凭证不进入日志，媒体 CDN 不接收账号 Cookie。
- 旧版本因 UNSUPPORTED_CAPABILITY 留下的酷狗状态，会按 revision 自动补验一次；取消/重新保存后，旧验证不能覆盖新会话。左侧平台、右侧官方登录/手动区域与连线同步显示验证状态；重新打开面板不退回未登录指引。酷狗歌单抽屉不再误发网易云个人歌单请求。
- 现有 V14/V17 等迁移不改动；原表已支持 kugou。允许将酷狗歌曲保存到本地歌单及 M3U 官方稳定页面链接。

## 页面一致性

搜索、歌手、歌单详情复用同一个 OnlineSongList：封面/歌曲表头中心对齐，歌手/专辑/时长/操作同列居中，播放和加号使用相同尺寸 SVG，金色 VIP 保留。简介/卡片和歌曲共用滚动区，表头吸顶。酷狗账号使用蓝色品牌操作区，节点连线跟随平台；矮窗口收紧间距并保持面板滚动与可见关闭入口。

## 官方来源与实测

实现依据为本机直接读取的当前官网脚本：

- https://www.kugou.com/yy/static/js/search/search.js
- https://staticssl.kugou.com/common/js/min/infSign.min.js
- https://staticssl.kugou.com/common/js/min/npm/getBaseInfo.min.js
- https://www.kugou.com/yy/static/js/play/playbyAudio.js
- https://www.kugou.com/yy/special/single/8221451.html
- https://staticssl.kugou.com/common/js/min/popuplogin-min.js
- https://staticssl.kugou.com/common/js/min/login/kguser.v2.min.js

签名常量来自公开网页协议，不是用户凭证。旧 songsearch 接口 HTTP 200 返回空列表，已避免沿用。当前 complexsearch/v2/search/song 及 v1/search/author、v1/search/special 使用官网参数和固定 JSONP 回调（仅解析固定外壳，拒绝任意 JS）。play/songinfo 返回官方安全验证时显示固定提示，不把错误当空成功或版权判断。

真实原生 IPC（native-results.json）：

- “曾沛慈”：歌曲 50 首；歌手 7016 优先，粉丝 225483；另一个同名 22642516。精确 SingerId 筛选得到 100 首匹配作品。
- 公开歌单 30 个；8221451 搜索总数 57，官网详情实际返回 30，complete=false，页面不会替换队列。
- 初次未登录实测：原曲 gj7i4a5、25a8zxd7 均返回 UPSTREAM_REJECTED/官方安全验证要求。随后用户登录成功，反馈账号页面仍显示未验证；已定位并修复固定 unsupported 的实现缺口。
- 登录后官网会话复核：AutoLogin 返回同账号、同令牌的有效会话（仅记录比较结果）；原曲 gj7i4a5 的 songinfo 返回 status=1、正式地址及歌词、非试听；CDN Range返回206、audio/mpeg、bytes 0-63/3899781。证据见 official-session-evidence.log，真实播放/seek/长播与接口证据分开记录。
- 登录后公开歌单旧页仍返回30/57首，新版 songlist 页面返回10首，不冒充完整清单；个人歌单同步仍未实现。
- 检查前后主播放器 Audio、src、暂停、歌曲和队列保持一致。

## 验证记录

检查点：`WORKBENCH_ROOT\.codex-checkpoints\kugou-online-20261021`。before.bundle 验证通过，before.patch 与 untracked 目录保留前轮未提交成果；没有修改用户音频或迁移个人数据库。

- Rust：185 项通过，4 项既有 opt-in 忽略；严格 Clippy 通过，cargo build通过，日志见 build-account-final.log，保留 MSVC linker_messages 提示。新增同账号/域/令牌/有效期验证边界回归。
- 前端352项通过（38文件，--maxWorkers=2），构建通过。日志 frontend-account-fix.log、frontend-account-build.log；全并发时10项既有5秒超时，限制worker后全过，不延长超时或削弱断言。新增酷狗登录事件/保存/取消独立性、账号状态同步和个人歌单请求隔离回归。
- 隔离 Edge：5 个页面 × 2 尺寸 × 2 主题 = 20 张截图；自动验证列中心、按钮中心、控制栏避让、简介滚出和吸顶。已人工查看代表性截图并调整矮窗口账号面板及状态对比度。使用官网公开元数据及模拟 IPC，不冒充原生完整业务验收。
- 账号修复后补验4张已验证状态截图（两尺寸/两主题），左侧已登录、右侧绿色状态与连线均更新；真实官网独立登录页显示二维码，无脚本异常。
- 隔离真实 Edge 合成 WAV：酷狗路径截断流后同一个 Audio、2 次 resolve、约 69.008 秒恢复、无错误。此为播放器恢复验证，不是酷狗 CDN/真实账号出声验证。
- `npm run tauri dev` 等价 CLI 开发进程使用检查点内临时 dev-config.json，复用 1422 Vite；生产 tauri.conf.json 与发布 hook 未改，窗口正常响应。未打包、未提交。

## 待验收与尚未打通

1. 开发版 → 音乐 → 酷狗，搜索“曾沛慈”，核对宽窄窗口、亮暗主题、歌手返回与连续滚动。
2. 账号 → 酷狗：已有会话自动补验，或点击“重新验证”；成功后左侧已登录、右侧验证有效。后续视觉已移除装饰节点和连线。重新登录直接显示官方二维码/手机登录，无需寻找首页按钮。
3. 登录后重试原歌曲，核验真正的 CDN/暂停/seek/完整播放；已有正式地址与歌词证据，不把接口成功或账号有效当作长播完成。
4. “搜歌单”进入详情：小型完整歌单应仅选曲后替换队列；被官网截断的歌单须保持明确提示与禁用操作。完整大歌单读取与酷狗个人歌单同步尚未实现，不能视为整个酷狗在线范围已全部完成。

原生新版启动后自动补验成功：SQLite status=verified、failure_code为空。账号状态只由应用验证流程写回，测试脚本对个人数据库均只读。

后续继续核验原生播放/seek/长播与完整歌单能力；保留当前精确失败，不以第三方源、换歌、静默试听或伪造完整清单绕开限制。

2026-10-23 右侧“我的歌单”已固定本地/网易云/酷狗/QQ四页签，与顶部播放源独立；酷狗页签可浏览及搜索公开歌单，打开详情后返回原页签。个人歌单同步仍未实现，不把公开歌单结果称为本人收藏。搜索和列表标题已统一为官方图标与名称胶囊。QQ新增范围见 QQMUSIC_ONLINE.md。
