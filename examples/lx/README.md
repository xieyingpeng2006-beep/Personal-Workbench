# 极简播放测试

网易云官方接口测试另见 [NETEASE_OFFICIAL_TEST.md](./NETEASE_OFFICIAL_TEST.md) 和 [netease-official-test.js](./netease-official-test.js)：只请求网易云官方服务，支持手动填写MUSIC_U的受限通道，不依赖第三方解析。

1. 打开音乐面板的“LX 音源”，运行域名白名单填写 `www.soundhelix.com`（不加协议、路径或通配符）。
2. 点“选择本地 .js”，选择本目录的 `test.js`；点“检查并启用”。
3. 展开“用歌曲信息解析试听”，保留默认 JSON，点“解析并试听”。任意合法歌曲信息对象都会返回同一条 MP3；无需 Cookie、API key 或加密库。
4. 出声后拖动进度，验证 Range/seek。示例的 `128k` 是插件能力占位，实际编码由远端文件决定。

脚本只返回 SoundHelix 公开示例地址，音频仍必须经过现有 Broker 白名单/DNS 检查和媒体代理，不直接绕过沙箱。该测试不验证第三方脚本的 API 请求或加密实现。公开服务器的网络可达性会影响播放。

示例来源：https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3

开发版终端中 `js_error` 提供异常 name、message、stack；`lx-source.js:行:列` 对应原始脚本。输出限长、转义终端控制字符，并对常见凭证/URL脱敏；IPC 仍只返回固定错误码，发布版不打印异常详情。

已有音源如果显示已保存域名为空：选择音源，在“已选音源运行域名”填写 `www.soundhelix.com`，点“保存运行域名”，再点“检查并启用”。上方新导入字段不会更新已有音源。
