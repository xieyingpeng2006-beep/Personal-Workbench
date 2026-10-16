# 网易云官方接口沙箱测试

脚本：[netease-official-test.js](./netease-official-test.js)。只调用网易云官方 `https://music.163.com/api/song/enhance/player/url`，返回地址只接受网易云 `music.126.net` / `music.163.com` 及其子域。没有第三方解析服务，也没有 SoundHelix 回退。

## 测试步骤

1. 复制脚本到仓库外的个人目录，先保持 `const MUSIC_U = '';` 不变。
2. 打开音乐面板 → LX 音源，作为**新音源**导入这份文件。新导入运行域名先填 `music.163.com`，点“检查并启用”。不要选旧的3.js音源。
3. 在“用歌曲信息解析试听”选择 `wy`、`128k`，填入真实网易云歌曲的数字ID。例如以下JSON是格式示例，不保证这首歌当前对你的账号/地区可用：

   ```json
   {"songmid":"186016"}
   ```

4. 点“解析并试听”，查看终端 `[lx-worker] console`、`js_error` 和 `[lx-media]`。输入ID必须来自网易云歌曲页面；QQ的songmid、歌名、专辑ID不可替代。
5. 若接口返回直链，但随后 `domain_forbidden`：找到 `official media host` 或 Broker 拒绝日志中的**精确CDN域名**，在当前选中音源的运行域名中保留 `music.163.com` 并加入该域名，点“保存运行域名”，再“检查并启用”并重试。只填域名，不填完整签名URL，不使用通配符。
6. 验收时同时观察：`official resolve success` → `proxy_ready` → `upstream_response status=200/206` → Audio进度推进、实际出声及拖动进度可继续播放。单独HTTP 200或resolve成功不代表已经出声。

## 使用自己手动填写的 MUSIC_U

如果匿名请求没有直链，可在刚才的**个人副本**中，将 `MUSIC_U` 的空字符串替换为你自己的值，可以只填MUSIC_U值、`MUSIC_U=值`，也可以粘贴包含MUSIC_U的完整Cookie。脚本与Broker分别提取唯一的MUSIC_U，其它字段全部丢弃；重复MUSIC_U、空值和头部控制字符会明确拒绝。然后重新导入该副本、检查域名并启用，再解析同一首你有权限播放的歌。不要填在歌曲JSON里，歌曲参数会过滤凭证字段。

脚本通过 `lx.request` 的 `headers.Cookie` 发送 `MUSIC_U=<手填值>`。它不会自动读取应用已保存账号。包含值的文件及导入脚本会保存在本机，因此不要提交或分享该副本，也不用把凭证发到聊天中。

此次Broker例外仅允许已授权的 `https://music.163.com/api/song/enhance/player/url` 原始POST请求发送单一MUSIC_U字段；其它域名、接口和GET仍拒绝；完整Cookie里的额外字段会丢弃，不会发出。粘贴输入最多8192字节，过滤后Cookie仍最多2048字节。任何重定向（含同源307/308）移除此头，CDN媒体请求也不会带它。Authorization、Host、Proxy-Authorization及Set-Cookie仍禁止。

## 日志与失败含义

| 日志/错误 | 含义与下一步 |
| --- | --- |
| `official_invalid_songmid` | 需要网易云数字歌曲ID。 |
| `official_http_403`等 | 网易云HTTP拒绝；不是JS库缺失。 |
| `official_api_301`等 | 顶层业务拒绝；数字码保留，原始响应正文不输出。 |
| `official_no_url_404`等 | 接口返回了歌曲条目但没有可播放URL。检查歌曲可用性/地区/账号权限，可手动填写MUSIC_U再试；不能据此断言一定缺Cookie或加密库。 |
| `official_trial_only` | 仅返回试听片段，本测试不把试听当完整播放成功。 |
| `official_unexpected_media_host` | 返回地址不在网易云域名边界，脚本主动拒绝。 |
| `domain_forbidden` | 精确目标域名还未保存授权，按上面第5步处理。 |
| `header_forbidden` | 查看Broker固定拒绝原因；检查是否存在唯一非空MUSIC_U、重复字段、换行或超长输入。 |
| `http_timeout` / `http_unavailable` | 网络/Broker请求失败，原有时限保持。 |

本脚本使用项目已有的普通表单接口，参数为 `ids=[歌曲ID]`、`br=128000`，没有调用 `crypto`、AES/RSA、WebCrypto或sign，也不需要浏览器URL全局对象，因此本轮不新增加密垫片。它不是完整weapi/eapi实现。若以后切换到其它加密接口，再针对那个协议补实现和已知向量测试。

本次匿名实测：官方接口HTTP 200、顶层code 200，但所测歌曲条目code 404、url为空。该结果证明官方接口可达及请求被处理，**没有证明真实歌曲可播放**。带真实MUSIC_U和最终出声由用户复测；Cookie并不保证任何歌曲都可获取完整直链。

修正版1.1.0支持对象及JSON字符串形式的歌曲信息，并兼容把完整JSON对象误粘贴进songmid字段的情况。例如`{"songmid":"1430287528"}`会发送表单`ids=[1430287528]`。正常使用仍将整个JSON填写到“LX 歌曲信息”文本框。终端`official song ID accepted`表示ID校验通过；`header_sanitized name=cookie retained=MUSIC_U discarded_fields=N`只记录保留字段和丢弃数量，不打印任何字段值。
