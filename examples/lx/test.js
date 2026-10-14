/*!
 * @name LX 极简 MP3 播放测试
 * @description 固定返回 SoundHelix 示例 MP3；运行域名白名单填写 www.soundhelix.com
 * @version 1.0.0
 * @author Workbench test fixture
 */

// 不请求账号、API 或加密库；忽略歌曲参数，固定返回同一个公开测试音频。
lx.on(lx.EVENT_NAMES.request, async () =>
  'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3'
);

lx.send(lx.EVENT_NAMES.inited, {
  status: true,
  sources: {
    tx: {
      name: 'SoundHelix 播放链路测试',
      type: 'music',
      actions: ['musicUrl'],
      qualitys: ['128k'],
    },
  },
});
