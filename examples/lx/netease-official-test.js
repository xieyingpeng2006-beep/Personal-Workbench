/**
 * @name 网易云官方接口测试
 * @description 只调用 music.163.com，返回网易云 CDN 音频地址；不使用第三方解析。
 * @version 1.1.0
 * @author Workbench
 */
(function () {
  'use strict';
  // 可留空、填 MUSIC_U 的值，或粘贴包含 MUSIC_U 的完整 Cookie；只发送 MUSIC_U。
  // 不输出、不分享含凭证的副本。脚本导入后会保存在本机。
  const MUSIC_U = '';
  const endpoint = 'https://music.163.com/api/song/enhance/player/url';

  function accountHeader(input) {
    const raw = input.trim();
    if (!raw) return '';
    if (raw.length > 8192 || /[^\x20-\x7e]/.test(raw)) throw new Error('official_invalid_account_input');
    let value = raw;
    if (raw.includes(';') || /^MUSIC_U\s*=/.test(raw)) {
      const fields = raw.split(';').map(part => part.trim()).filter(part => /^MUSIC_U\s*=/.test(part));
      if (fields.length !== 1) throw new Error('official_missing_or_duplicate_account_field');
      value = fields[0].slice(fields[0].indexOf('=') + 1).trim();
    }
    if (!/^[a-z0-9._~%+\/-]+={0,2}$/i.test(value) || value.length > 2040) throw new Error('official_invalid_account_input');
    return 'MUSIC_U=' + value;
  }

  function songId(input) {
    let value = input;
    // Accept an object or one JSON-encoded musicInfo object. Also tolerate a JSON
    // object pasted into songmid; never stringify an object as the song ID.
    for (let depth = 0; depth < 3; depth++) {
      if (typeof value === 'string') {
        value = value.trim();
        if (value.startsWith('{') && value.length <= 4096) {
          try { value = JSON.parse(value); } catch { throw new Error('official_invalid_songmid'); }
        }
      }
      if (value && typeof value === 'object' && !Array.isArray(value)) value = value.songmid ?? value.id;
      else break;
    }
    if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('official_invalid_songmid');
    if (typeof value !== 'string' && typeof value !== 'number') throw new Error('official_invalid_songmid');
    const id = String(value).trim();
    if (!/^[1-9][0-9]{0,17}$/.test(id)) throw new Error('official_invalid_songmid');
    return id;
  }

  lx.on(lx.EVENT_NAMES.request, ({ source, action, info }) => new Promise((resolve, reject) => {
    if (source !== 'wy' || action !== 'musicUrl' || info.type !== '128k') {
      return reject(new Error('official_unsupported_request'));
    }
    const id = songId(info.musicInfo);
    const headers = { Referer: 'https://music.163.com/' };
    const account = accountHeader(MUSIC_U);
    if (account) headers.Cookie = account;
    console.log('official song ID accepted');
    console.log('official resolve start');
    lx.request(endpoint, { method: 'POST', headers, form: { ids: '[' + id + ']', br: '128000' } }, (error, response, body) => {
      if (error) return reject(error);
      try {
        console.log('official HTTP status', response.statusCode);
        if (response.statusCode !== 200) throw new Error('official_http_' + response.statusCode);
        let data;
        try { data = typeof body === 'string' ? JSON.parse(body) : body; }
        catch { throw new Error('official_invalid_json'); }
        const code = typeof data?.code === 'number' ? data.code : 'missing';
        console.log('official API code', code);
        if (code !== 200) throw new Error('official_api_' + code);
        const track = Array.isArray(data.data) ? data.data.find(row => String(row?.id) === id) : null;
        if (!track) throw new Error('official_missing_track');
        const trackCode = typeof track.code === 'number' ? track.code : 'missing';
        console.log('official track code', trackCode);
        if (typeof track.url !== 'string' || !track.url) throw new Error('official_no_url_' + trackCode);
        if (trackCode !== 200) throw new Error('official_track_' + trackCode);
        if (track.freeTrialInfo) throw new Error('official_trial_only');
        // QuickJS need not provide a browser URL global. Broker revalidates the full URL.
        const match = /^https?:\/\/((?:[a-z0-9-]+\.)*music\.(?:126\.net|163\.com))(?:\/[^#\s]*)?$/i.exec(track.url);
        if (!match) throw new Error('official_unexpected_media_host');
        console.log('official media host', match[1].toLowerCase());
        console.log('official resolve success');
        resolve(track.url.replace(/^http:/i, 'https:'));
      } catch (cause) { reject(cause); }
    });
  }));

  // No network call during probe; all requests happen after clicking resolve.
  lx.send(lx.EVENT_NAMES.inited, {
    status: true,
    sources: { wy: { name: '网易云官方测试', type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } },
  });
})();
