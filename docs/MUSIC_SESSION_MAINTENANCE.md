# 音乐账号会话维护（2026-10-25）

## 范围与根因

承接歌单左侧抽屉修复后用户反馈：酷狗、QQ 登录会失效，希望尽量延长登录，并检查网易云。

- 酷狗原验证已执行官网 AutoLogin，但丢弃成功响应的 KuGoo Set-Cookie。旧会话曾返回固定 error_code=20018，原代码把它当作无法确认而非需要重新登录。用户完成官方登录后，歌单恢复。
- QQ 官方登录原本只保存 uin、qqmusic_key、tmeLoginType，丢失登录类型和官方 OAuth 续期字段。旧数据库没有这些字段时无法凭空补回；下一次官方登录会完整保存白名单字段。
- 三平台的 verified 是上次结果，原代码没有周期复查；账号面板只反复读取同一数据库状态，服务器端失效后容易长期显示“已登录”。

## 实现

- 原生维护任务每分钟检查是否到期，不依赖打开音乐或账号面板。正常会话每 6 小时验证/尝试续期；临时失败每 30 分钟重试。休眠恢复后检查实际时间差；明确 NOT_LOGGED_IN 停止自动重试，等待官方登录或用户重验。
- 同平台单个任务；任务开始时间额外限频，数据库写入失败也不会每分钟重发。读取账号 revision 与创建任务处于同一互斥区间，手动保存/清除会取消旧任务。
- 续期 Cookie、验证状态、时间、失败码在同一 SQLite UPDATE 中提交，WHERE revision 防止旧响应覆盖新登录或清除。正常续期不改变账号身份/revision，不失效播放器媒体或队列。
- 酷狗保存匹配用户、官方 Domain、未过期的 KuGoo；拒绝其它用户、删除 Cookie、非官方域。20017/20018 明确提示重新登录。
- QQ 登录保存对应 QQ/微信类型的 OAuth 白名单字段，不混用两种登录，不读取其它浏览 Cookie。QQLogin 成功必须有成功码、同一 musicid、有效 musickey；成功立即提交，避免后续网络失败丢弃已轮换的凭证。微信使用官方 login_get_musickey 的音乐凭证模式（get_access_token=0），读取 JSON 中 music_uin/music_key/wxrefresh_token，并合并合规响应 Cookie。模式 1 只返回微信访问令牌及空音乐凭证，不算音乐续期成功。账号 ID 保持 u64 精度，匹配身份及 openid，拒绝其它账号或畸形字段。续期失败仍独立验证原凭证，不把续期被拒误判为退出登录。
- 网易云保留官方 __csrf 伴随字段；账号验证成功后合并官方新 MUSIC_U/__csrf。官网 token/refresh 在当前真实会话上的探测返回 code400，因此未把该端点宣称为已支持自动续期，也没有引入新的加密依赖或猜测成功。
- 所有请求均使用既有拒绝跳转的共享官方 HTTP 客户端、限时和响应体上限。Cookie/令牌/账号标识/原始响应不写日志，不返回前端；前端只轮询脱敏状态。
- 账号 UI 区分“已保存 · 需重新登录”与临时未验证，旧 saved 事件不能覆盖明确失效状态。面板关闭时每分钟更新状态，打开时沿用快速轮询；卸载释放计时器。

## 验证与限制

- 前端 363 项/39 文件及构建通过；12 张三平台、亮暗、1280/960 截图和溢出断言通过，代表截图已查看。
- Rust 覆盖续期原子写入/旧 revision/清除后迟到响应、定时及失败退避、Cookie 域与删除过滤、QQ 身份校验与伴随字段、微信 JSON 新凭证及大整数 ID、网易云 CSRF 白名单；最终 228 项通过/7 项忽略，严格 Clippy 及构建通过。
- 已完成真实 IPC：网易云 2、酷狗 8、QQ 2 个歌单，三平台 verified；酷狗及 QQ 微信登录的 SQLite 主凭证确实改变，账号检查时间更新。同 Audio/媒体地址/暂停状态/队列保持。
- QQ 号码登录的旧凭证续期探测返回 10006，没有下发新 key，原会话仍有效。用户随后在官方窗口选择微信登录，已保存微信续期字段；官方音乐凭证模式 code=0、subcode=0，返回同一账号的新 music_key。该结果只适用于本轮验证的微信登录分支，不能扩展成 QQ 号码登录也已真实续期成功。网易云当前有效，但本轮没有观察到 MUSIC_U 轮换。
- 不承诺永久登录或固定天数。服务端撤销、账号安全验证、软件关闭期间到期仍可能要求用户重新登录。没有进行多日连续运行测试，没有修改任何音乐平台的账号安全设置。
- 最新开发版在1420重新打开，重启后6张原生三平台亮暗截图通过，三平台均显示已登录/VIP，代表截图已查看。原主题已恢复，停留在QQ账号面板供验收。未打安装包；既有 MSVC 链接提示及前端 chunk 大小提示保留。

## 证据与恢复

检查点：`WORKBENCH_ROOT\.codex-checkpoints\kugou-session-20261024`。修改前提交 `753ebbf9f948fec5019a2c17c5d942ddd1e3cbd9`，`before.bundle` 已验证。

日志为 frontend-test.log/build.log/rust-test-final.log/clippy.log/cargo-build.log；visual.json 与 12 张隔离截图，native-ui.json 与 6 张原生截图；native.json/native-retry.json 只记录状态、歌单数量、凭证是否变化及媒体不变布尔值，不保存凭证。10月25日首次复查出现酷狗连接错误及QQ超时，一次有限重试恢复三平台歌单，不因网络错误清除账号。

协议依据：酷狗官方 `https://staticssl.kugou.com/common/js/min/login/kguser.v2.min.js`；QQ 官方 `https://y.qq.com/portal/wx_redirect.html` 与 ryqq common bundle；网易云官网 core/frame 脚本。QQLogin 续期参数参考开源实现 `https://github.com/jsososo/QQMusicApi/blob/master/routes/user.js`，请求直接发送腾讯官方域名，绝不发送用户凭证至参考项目或第三方服务。
