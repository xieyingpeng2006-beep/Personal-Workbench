# 官方通道与媒体会话：第一阶段

日期：2026-10-12。用户已授权实施本阶段；LX JS 引擎、插件管理与新跨源策略须等待人工验收后再开始。

## 检查点与范围

- 修改前 HEAD：`d8e7d350fee445f8ea8082cfe3001d702c56241d`。
- 检查点：`WORKBENCH_ROOT\.codex-checkpoints\official-media-phase1-20261011`。含经过校验的完整 Git bundle、HEAD/工作区状态、父目录交接文档、SQLite backup 一致性备份（integrity_check=ok）。不包含账号凭证。
- 保留 V1–V13、四源身份/队列/搜索/HMR、单 Audio、原生本地曲库 asset 协议及已有酷狗到网易云回退。没有引入 LX 引擎、脚本导入或新迁移。

## QQ 搜索诊断与修复边界

现场读取[官方网页](https://y.qq.com/n/ryqq/search?w=%E7%A8%BB%E9%A6%99)及其 Page/search/common 脚本。模块仍为 `music.search.SearchCgiService.DoSearchForQQMusicDesktop`，网页参数为 `ct=24, cv=4747474, remoteplace=yqq.yqq.yqq`，含 searchid、page_num、num_per_page、search_type。现网页请求额外使用 getSecuritySign 和 ag-1 编码；本阶段没有实现该完整协议，不能宣称完整搜索/VIP签名已破解。

更新标准请求参数；主接口为空、超时、网络或服务拒绝时，在总预算内调用网页自身使用的[官方 smartbox](https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg)。候选为真实 songmid，保留 QQ 身份。前端明确提示候选数量、时长与 VIP 元数据可能不完整；不会伪造时长或将未知权限标成免费。主请求和候选请求各最多2秒、总操作5秒，取消沿用 window/requestId。

日志包含方法、主机、路径、RPC模块/方法、参数名、分页/客户端参数、关键词长度、签名模式、是否携带凭证、HTTP/API状态、结果数量及耗时。关键词正文、uin、Cookie、authst、sign、Vkey、音频地址和歌词正文不输出。

现场原生复测“稻香”得到4首QQ候选和1057字符歌词；一次冷连接候选请求超过2秒，明确超时，后续复测成功。完整桌面搜索仍被上游抑制，候选接口也没有永久可用保证。

## 媒体会话数据流

`player → MusicService → music_play_url(requestId, mediaSessionId) → 官方解析 → MediaSessions → http://127.0.0.1:<随机端口>/media/<UUID> → 单一 HTMLAudio`

- Rust共享原 OnceLock HTTP Client。禁止自动跨站重定向，代理显式逐跳检查平台 CDN allowlist、协议、端口、userinfo和跳数；不接受前端传入任意媒体URL。
- 仅绑定 IPv4 loopback 随机端口，校验 Host 与路径；最大64会话、16连接、8KiB请求头。前端只得到不透明URL，真实媒体地址与完整Cookie保留Rust内存。
- 每个平台附带其官方 Referer。Cookie仅发给该平台受信任API域名；签名CDN按URL授权，不将API登录Cookie散发至整个CDN域。重定向重新检查，不转发上游Set-Cookie。
- 支持 GET、HEAD、单段 Range（闭区间/开放末尾/后缀），透传200/206/416及Content-Range等必要头。使用有背压的分块流；连接头10秒、单块空闲30秒，媒体本体不会被共享Client默认15秒总请求超时截断。
- `music_suspend_session`结束现有流，保留65秒短租约供原60秒URL缓存复用；切歌等待取消确认后才重开缓存URL。暂停/恢复不重新解析或重置src/seek。
- `music_release_session`撤销会话；窗口销毁、owner dispose、请求早取消均清理。早取消有120秒有界墓碑，避免迟到创建。未使用会话120秒到期，活跃会话最长24小时并定期清理；播放器切换会缩短旧会话寿命。
- 本地播放、歌词优先读取和受控asset权限保持独立。在线账号保存不会取消本地解析或清空本地歌词。

## 账号与错误

三平台输入均使用密码框，保存继续经过候选格式、远端身份验证、Mutex读改写与原子文件提交。失败保留旧文件与输入；清除不联网。沿用本机 `music.cookie` JSON存储，没有宣称新增系统凭证库加密。

网易云支持完整Cookie或原MUSIC_U兼容输入；QQ校验uin/qqmusic_key及返回身份；酷狗识别userid/token或KuGoo字段，使用官网登录脚本中的 `login-user.kugou.com/v1/autologin`。酷狗只有响应可核验且身份匹配才保存；不把昵称、追踪Cookie、脚本返回的模糊成功当成已登录。未取得真实有效酷狗Cookie完成端到端成功验证；接口不兼容时明确拒绝新保存并保留旧配置。

无Cookie不设前端播放门槛：三平台搜索可匿名；网易云免费歌曲也尝试标准播放API及公共外链，QQ匿名Vkey、酷狗匿名解析保留。酷狗搜索单独给予5秒含正文预算，播放仍单接口2秒/总5秒；保留HTTPS证书校验。旧匿名搜索域的HTTPS证书不匹配，搜索继续使用原HTTP端点，绝不发送Cookie。新增酷狗hash歌词搜索/下载及Base64解析。

对外稳定错误码为 NOT_LOGGED_IN、VIP_REQUIRED、COPYRIGHT_RESTRICTED、NETWORK_TIMEOUT，并保留 SIGNATURE_INVALID、UPSTREAM_REJECTED、UNAVAILABLE、INVALID_RESPONSE、NETWORK_ERROR 等必要区别；前端兼容旧kind。只有上游有确切证据才归类VIP/版权；空URL统一明确不可用，不猜测用户是否有会员。

## 验证与人工验收

- 保留原312前端/175 Rust测试。最终门禁结果见 PROJECT_SUMMARY.md 7.37。
- Rust真实TCP测试覆盖GET/HEAD/三种Range/206/416、Cookie/Referer、错误Host/方法/URL、跨窗口撤销、先取消后创建、慢响应头/慢正文取消、暂停租约复用与过期。
- 按需 `cargo test --offline --locked loopback_real_html_audio_play_pause_seek -- --ignored --nocapture` 启动仅测试构建可用的本地WAV上游，通过生产代理与独立Edge真实Audio完成播放、暂停、seek到7秒、继续播放。10秒音频时长正确。该测试不访问用户账号或原生播放器。
- 原四源浏览器专项通过：搜索/错误状态隔离、400–1600px亮暗、官方图标、真实HTMLAudio与HMR单owner。原生只读联网探针：QQ4/酷狗30/网易云30结果，QQ/酷狗歌词成功，原Audio/src/四队列/暂停状态不变。
- 抽测的三平台歌曲未获得可用官方直链：网易云404/空URL，QQ空purl，酷狗返回无效响应。代理的真实音频测试通过不代表三平台VIP/匿名免费直链已端到端验收。
- `npm run tauri dev` 保留供人工验收。临时CDP仅本机127.0.0.1:19227及本次启动环境，不写项目配置；复用已有WebView profile。未自动修改账号、个人曲库、应用列表、队列或背景。

人工请依次检查三源搜索与歌词、账号失败保留/成功后重新解析、可用歌曲的播放/seek/暂停、受限歌曲提示和切回本地播放。以你的真实账号及实际听感为准，验收确认前不进入LX阶段。不自动提交或重打安装包；旧7.32安装包不包含本阶段修改。

## 回退

停止开发程序后，可从检查点bundle在独立目录还原修改前源码进行比对。数据库本阶段未迁移，不需要为回退本阶段恢复个人数据库；一致性备份只作为保底，不覆盖后续新增数据。父目录和仓库交接文档须同步回退，不能只替换其中一份。
