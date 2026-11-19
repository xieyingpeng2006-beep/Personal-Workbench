// Synthetic data only. This isolated browser never reads the desktop's database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { assertReadableGlass, assertGlassForeground } from './visual-contrast.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_UI_OUTPUT;
if (!output) throw Error('Set WB_UI_OUTPUT to an evidence directory');
await mkdir(output, { recursive: true });
const before = process.env.WB_UI_BASELINE === '1';
const wallpaper = process.env.WB_UI_WALLPAPER === '1';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await context.addInitScript(({ wallpaper }) => {
  localStorage.setItem('wb_agent_open', '0');
  window.isTauri = true;
  const canvas = document.createElement('canvas'); canvas.width = 1440; canvas.height = 900;
  const ctx = canvas.getContext('2d'), gradient = ctx.createLinearGradient(0, 0, 1440, 900);
  gradient.addColorStop(0, '#f6efe4'); gradient.addColorStop(.4, '#70beca'); gradient.addColorStop(1, '#092a45');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 1440, 900);
  for (let y = 0; y < 900; y += 35) { ctx.strokeStyle = y % 2 ? '#ffffff66' : '#102f4b44'; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1440, y + 80); ctx.stroke(); }
  const background = wallpaper ? { entry: { path: 'C:\\Fixture\\wallpaper.png', kind: 'image', width: 1440, height: 900, bytes: 10000, modified: 1 }, url: canvas.toDataURL(), error: null } : null;
  let sequence = 0;
  const tracks = Array.from({ length: 340 }, (_, i) => ({ id: `fixture-${i}`, canonical_path: `C:\\Fixture\\song-${i}.flac`, title: i ? `晚风里的歌 ${i + 1}` : '给未来的自己 · 一首名字很长的本地歌曲', artists: ['示例歌手'], album: '沿途风景', duration_ms: 234000, availability: 'available', lyric_path: null }));
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback: () => ++sequence, unregisterCallback: () => {},
    invoke: async (command, args = {}) => {
      if (command === 'plugin:sql|load') return args.db;
      if (command === 'plugin:sql|select') return [];
      if (command === 'plugin:sql|execute') return { rowsAffected: 1, lastInsertId: 1 };
      if (command === 'plugin:event|listen') return ++sequence;
      if (command === 'system_player_connect') return [];
      if (command === 'backgrounds_read') return { app: background, player: background };
      if (command === 'music_account_status') return { status: 'unconfigured', configured: false };
      if (command === 'library_list') return { tracks, roots: Array.from({ length: 8 }, (_, i) => ({ id: `root-${i}`, canonical_path: `C:\\音乐收藏\\文件夹 ${i + 1}`, track_count: 40, recursive: true })) };
      if (command === 'lyric_state') return { binding: null, cache: null, generation: 0 };
      if (command === 'lyric_cache_put') return true;
      if (command === 'playlist_list' || command === 'playlist_items') return [];
      if (command === 'default_task_file') return '';
      if (command === 'has_music_cookie' || command === 'has_api_key' || command === 'plugin:notification|is_permission_granted') return false;
      return null;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
}, { wallpaper });
const page = await context.newPage(), errors = [], report = { layouts: [], performance: {}, contrast: [], wallpaper, errors };
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto(process.env.WB_LAYOUT_URL || 'http://localhost:1420');
  await page.getByRole('navigation', { name: '主入口' }).waitFor();
  await page.locator(wallpaper ? '.auxiliary-rail[data-liquid-glass="ready"]' : '.auxiliary-rail').waitFor();
  report.performance.lens = await page.evaluate(async () => {
    const { createLensMap } = await import('/src/lib/liquidGlass.ts');
    return [[80, 600], [200, 600], [760, 72]].map(([w, h]) => {
      const times = [];
      for (let i = 0; i < 5; i++) { const start = performance.now(); createLensMap(w, h, 24, 2); times.push(performance.now() - start); }
      return { size: [w, h], dpr: 2, medianMs: times.sort((a, b) => a - b)[2] };
    });
  });
  report.performance.navigation = await page.evaluate(async () => {
    const times = [], longTasks = [];
    const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(e => e.duration)));
    observer.observe({ type: 'longtask', buffered: false });
    for (let i = 0; i < 12; i++) {
      const button = [...document.querySelectorAll('.auxiliary-rail .nav-item')].find(n => n.textContent === (i % 2 ? '今日' : '日程'));
      const start = performance.now(); button.click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      times.push(performance.now() - start);
      window.scrollTo(0, i % 2 ? 0 : 400);
    }
    observer.disconnect();
    return { samplesMs: times, longTasksMs: longTasks };
  });
  await page.evaluate(async () => {
    const { player } = await import('/src/lib/player.ts');
    player.queue = [{ id: 'fixture-0', source: 'local', name: '给未来的自己 · 一首名字很长的本地歌曲', artist: '示例歌手', album: '沿途风景', pic: '', durationMs: 234000 }];
    player.index = 0;
    player.lyrics = '[00:00]把一天轻轻收好\n[00:10]远处的灯亮起来\n[00:20]脚步落在晚风里\n[00:30]让此刻慢下来';
    player.coverUrl = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><rect width="500" height="500" fill="#619aab"/><circle cx="250" cy="230" r="150" fill="#f1cfaa"/></svg>');
    player.emit(); window.__uiAudio = player.audio; window.__uiSource = player.audio.src;
  });
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
    for (const view of ['今日', '日程', '24h时间安排', '待办', '资金', '任务计划', '复盘']) {
      const button = page.locator('.auxiliary-rail .nav-item').filter({ hasText: view });
      await button.click();
      await page.locator('.topbar h1').filter({ hasText: view }).waitFor();
      await page.waitForTimeout(220);
      if (!before) report.contrast.push({ theme, view, ratio: await assertReadableGlass(page, '.topbar h1,.today-sub,.main .card-h h2') });
      await page.screenshot({ path: `${output}/page-${theme}-${view}.png` });
    }
    for (const view of ['Agent', '设置']) {
      await page.getByRole('navigation', { name: '主入口' }).getByRole('button', { name: view, exact: true }).click();
      await page.waitForTimeout(220);
      await page.screenshot({ path: `${output}/page-${theme}-${view}.png` });
    }
    await page.getByRole('navigation', { name: '主入口' }).getByRole('button', { name: '工作台', exact: true }).click();
  }
  await page.getByRole('button', { name: '音乐播放器', exact: true }).click();
  await page.getByRole('button', { name: '本地曲库', exact: true }).click();
  await page.getByRole('button', { name: /给未来的自己/ }).first().waitFor();
  for (const [width, height] of [[1440, 900], [1280, 840], [960, 640], [640, 720]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
      await page.waitForTimeout(150);
      const layout = await page.evaluate(() => {
        const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; };
        const record = box('.mp-record'), stage = box('.music-stage'), tracks = box('.mp-library-tracks');
        return { theme: document.documentElement.dataset.theme, viewport: [innerWidth, innerHeight], record, stage, tracks, bar: box('.mp-bar'), library: box('.mp-library'), title: box('.mp-song-name'), row: box('.mp-library-track'), overflow: document.documentElement.scrollWidth > innerWidth };
      });
      report.layouts.push(layout);
      if (!before) {
        assert(layout.record.top >= layout.stage.top && layout.record.bottom <= layout.stage.bottom, JSON.stringify(layout));
        // The approved centered stage leaves one full row in compact windows (56px).
        assert(layout.tracks.height >= layout.row.height, JSON.stringify(layout));
        assert(layout.library.bottom < layout.bar.top && !layout.overflow, JSON.stringify(layout));
        assert(layout.title.left > layout.record.right, JSON.stringify(layout));
        report.contrast.push({ theme, view: `local-${width}`, ratio: await assertReadableGlass(page, '.mp-library-actions strong,.mp-library-fold,.mp-library-columns') });
        if (wallpaper) await assertGlassForeground(page, '.mp-local-copy>.mp-song-name,.mp-local-copy>.mp-song-artist');
        else await assertReadableGlass(page, '.mp-local-copy>.mp-song-name,.mp-local-copy>.mp-song-artist');
      }
      await page.screenshot({ path: `${output}/local-${theme}-${width}.png` });
    }
  }
  if (!before) {
    // Folder expansion/pagination use the normal desktop viewport; compact layout is checked above.
    await page.setViewportSize({ width: 1280, height: 840 });
    const toggle = page.getByRole('button', { name: /已导入 8 个文件夹/ });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.getByRole('button', { name: '重新扫描', exact: true }).count(), 8);
    const rootsHeight = await page.locator('.mp-library-roots').evaluate(n => n.clientHeight);
    assert(rootsHeight > 0 && rootsHeight <= 100);
    assert(await page.locator('.mp-library-tracks').evaluate(n => n.clientHeight >= 56));
    await toggle.click();
    await page.locator('.mp-library-tracks').evaluate(node => node.scrollTop = 2000);
    await page.getByRole('button', { name: '下一页', exact: true }).click();
    assert.match(await page.locator('.mp-library-title').first().textContent(), /101/);
    assert.equal(await page.locator('.mp-library-tracks').evaluate(node => node.scrollTop), 0);
    await page.getByLabel('搜索本地曲库').fill('晚风里的歌 339');
    assert.equal(await page.locator('.mp-library-track').count(), 1);
    await page.getByLabel('搜索本地曲库').fill('');
    await page.getByRole('button', { name: '网易云', exact: true }).click();
    assert.equal(await page.locator('.mp-left > .mp-song-name').count(), 1);
    assert.equal(await page.locator('.mp-local-copy').count(), 0);
    await page.setViewportSize({ width: 960, height: 640 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
      await page.getByRole('button', { name: '全屏', exact: true }).click();
      await page.locator('.mp-pure').waitFor();
      await page.waitForTimeout(220);
      assert(await page.locator('.mp-record').evaluate(record => {
        const r = record.getBoundingClientRect(), stage = record.closest('.music-stage').getBoundingClientRect();
        return r.top >= stage.top && r.bottom <= stage.bottom;
      }));
      await page.screenshot({ path: `${output}/fullscreen-${theme}.png` });
      await page.getByRole('button', { name: '退出全屏', exact: true }).click();
      await page.locator('.mp-mask:not(.mp-pure)').waitFor();
    }
    assert(await page.evaluate(async () => { const { player } = await import('/src/lib/player.ts'); return player.audio === window.__uiAudio && player.audio.src === window.__uiSource && player.audio.paused; }));
  }
  assert.equal(errors.length, 0, errors.join('\n'));
} finally {
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ performance: report.performance, layouts: report.layouts.length, errors }));
  await browser.close();
}
