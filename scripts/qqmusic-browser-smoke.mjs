// Isolated browser fixture: no real account, DB or user playback is touched.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    localStorage.setItem('wb_agent_open', '0');
    let next = 0;
    window.__TAURI_INTERNALS__ = { transformCallback: () => ++next, unregisterCallback() {}, invoke: async (command, args = {}) => {
      if (command === 'plugin:sql|load') return args.db;
      if (command === 'plugin:sql|select') return [];
      if (command === 'plugin:sql|execute') return { rowsAffected: 1, lastInsertId: 1 };
      if (command === 'plugin:event|listen') return ++next;
      if (command === 'system_player_connect' || command === 'playlist_list' || command === 'playlist_items') return [];
      if (command === 'library_list') return { roots: [], tracks: [] };
      if (command === 'lyric_state') return { binding: null, cache: null, generation: 0 };
      if (command === 'music_search') {
        if (args.source === 'qqmusic' && args.keyword === '受限') throw '[unavailable] QQ音乐暂无匹配或接口/签名受限';
        return [{ source: args.source, id: 'same', name: `${args.source}测试曲`, artist: '歌手', album: '', pic: '', durationMs: 120000 }];
      }
      if (command === 'music_play_url') {
        if (window.__qqSmokeUrl) return window.__qqSmokeUrl;
        throw '[unavailable] 该歌曲暂无版权/需VIP，或解析失败';
      }
      if (command === 'music_lyric') return '[00:00]歌词';
      if (command === 'music_account_status') return { status: 'unconfigured', configured: false };
      if (command === 'default_task_file') return '';
      return false;
    }};
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.WB_LAYOUT_URL || 'http://localhost:1420');
  const rail = page.getByRole('navigation', { name: '主入口' });
  await rail.getByRole('button', { name: '应用', exact: true }).click();
  const qqApp = page.locator('.app-item').filter({ hasText: 'QQ音乐' });
  await qqApp.waitFor();
  assert.equal(await qqApp.locator('img').getAttribute('src'), '/brands/qqmusic.ico');
  await qqApp.locator('img').evaluate(img => img.decode());
  assert(await qqApp.locator('img').evaluate(img => img.complete && img.naturalWidth > 0));
  await rail.getByRole('button', { name: '音乐播放器', exact: true }).click();
  const tabs = page.locator('.mp-tabs > .mp-tab');
  assert.deepEqual((await tabs.allTextContents()).slice(0, 4), ['网易云', '酷狗', 'QQ音乐', '本地曲库']);
  for (const label of ['网易云', '酷狗', 'QQ音乐']) {
    await tabs.getByText(label, { exact: true }).click();
    await page.getByPlaceholder(`搜索${label}歌曲…`).fill(label);
    await page.getByRole('button', { name: '搜', exact: true }).click();
    await page.locator('.mp-result-name').waitFor();
  }
  for (const [label, source] of [['网易云','netease'],['酷狗','kugou'],['QQ音乐','qqmusic']]) {
    await tabs.getByText(label, { exact: true }).click();
    assert.equal(await page.getByPlaceholder(`搜索${label}歌曲…`).inputValue(), label);
    assert.equal(await page.locator('.mp-result-name').textContent(), `${source}测试曲`);
  }
  await page.getByPlaceholder('搜索QQ音乐歌曲…').fill('受限');
  await page.getByRole('button', { name: '搜', exact: true }).click();
  await page.getByText('QQ音乐暂无匹配或接口/签名受限', { exact: true }).waitFor();
  assert.equal(await page.locator('.mp-result-name').textContent(), 'qqmusic测试曲');
  await page.locator('.mp-result-name').click();
  await page.getByText(/该歌曲暂无版权\/需VIP，或解析失败/).waitFor();
  assert.equal(await page.getByLabel('当前播放音源').textContent(), '在线 · QQ音乐');
  const output = process.env.WB_LAYOUT_OUTPUT_DIR;
  if (output) await mkdir(output, { recursive: true });
  for (const width of [400, 736, 1024, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['light','dark']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
      for (const label of ['网易云','酷狗','QQ音乐','本地曲库']) {
        const tab = tabs.getByText(label, { exact: true });
        await tab.click();
        assert(await tab.isVisible());
        const box = await tab.boundingBox();
        assert(box.x >= 0 && box.x + box.width <= width + 1);
      }
      await tabs.getByText('QQ音乐', { exact: true }).click();
      if (output) await page.screenshot({ path: path.join(output, `qqmusic-${width}-${theme}.png`) });
    }
  }
  // Use a silent generated WAV only in this isolated fixture to exercise the
  // real HTMLAudio owner and QQ HMR handoff without depending on paid URLs.
  await page.evaluate(async () => {
    const { player, PlayerEngine } = await import('/src/lib/player.ts');
    const rate = 8000, samples = rate * 8, bytes = new ArrayBuffer(44 + samples * 2), view = new DataView(bytes);
    const text = (offset, value) => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, samples * 2, true);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })); window.__qqSmokeUrl = url;
    const song = (source, id) => ({ source, id, name: id, artist: '', album: '', pic: '', durationMs: 8000 });
    const check = (condition, message) => { if (!condition) throw Error(message); };
    let fresh;
    try {
      const audio = player.audio;
      await player.setQueue([song('qqmusic', 'qq-1'), song('qqmusic', 'qq-2')], 1);
      check(!audio.paused && player.playing, 'QQ fixture failed to play');
      player.addToQueue(song('netease', 'n')); player.addToQueue(song('kugou', 'k')); player.addToQueue({ ...song('local', 'l'), localUrl: url });
      audio.currentTime = 2; player.toggle();
      const position = audio.currentTime, src = audio.src;
      player.clearQueue('kugou');
      check(player.audio === audio && audio.paused && audio.src === src && Math.abs(audio.currentTime - position) < .1, 'Inactive queue changed paused QQ');
      player.prepareReplacement(); fresh = PlayerEngine.create();
      check(audio.paused && !audio.getAttribute('src'), 'Old Audio was not released');
      check(fresh.queueSource === 'qqmusic' && fresh.index === 1 && fresh.queueFor('qqmusic').length === 2, 'QQ HMR identity lost');
      check(fresh.queueFor('netease')[0].id === 'n' && fresh.queueFor('local')[0].id === 'l', 'Other HMR queues mixed');
      check(fresh.audio.paused && !fresh.audio.getAttribute('src'), 'HMR auto-played');
      fresh.toggle();
      const started = performance.now();
      while (fresh.audio.paused && performance.now() - started < 3000) await new Promise(resolve => setTimeout(resolve, 20));
      check(fresh.playing && !fresh.audio.paused && audio.paused, 'Explicit QQ resume failed or two Audio owners played');
      fresh.toggle();
      fresh.audio.dispatchEvent(new Event('ended'));
      check(fresh.index === 1 && fresh.audio.paused, 'Paused QQ advanced from a stale ended event');
    } finally { fresh?.dispose(); URL.revokeObjectURL(url); delete window.__qqSmokeUrl; }
  });
  assert.deepEqual(errors, []);
  console.log('PASS: official sidebar QQ icon; four-source tab order; isolated keywords/results/errors; unavailable URL stays in QQ; 400/736/1024/1600 px light/dark; real HTMLAudio QQ playback/pause/seek/queue/HMR owner handoff.');
} finally { await browser.close(); }
