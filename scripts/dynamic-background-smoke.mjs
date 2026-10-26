// Local media + synthetic IPC only. Never reads a desktop database or music account.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_PERF_OUTPUT, video = process.env.WB_PERF_VIDEO;
if (!output || !video) throw Error('Set WB_PERF_OUTPUT and WB_PERF_VIDEO (local compatible MP4)');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const report = { samples: [], checks: [], errors: [] };
try {
  // Reverse order on the second pair to reduce warmup/order bias.
  for (const [index, mode] of ['rgb', 'single', 'single', 'rgb'].entries()) {
    const context = await browser.newContext({ viewport: { width: 1707, height: 890 }, deviceScaleFactor: 1.5 });
    context.setDefaultTimeout(20000);
    await context.route('**/perf-video.mp4', route => route.fulfill({ path: video, contentType: 'video/mp4' }));
    await context.addInitScript(() => {
      window.isTauri = true; localStorage.setItem('wb_agent_open', '0'); let sequence = 0;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => ++sequence, unregisterCallback() {},
        invoke: async (command, args = {}) => {
          if (command === 'plugin:sql|load') return args.db;
          if (command === 'plugin:sql|select') return [];
          if (command === 'plugin:sql|execute') return { rowsAffected: 1, lastInsertId: 1 };
          if (command === 'plugin:event|listen') return ++sequence;
          if (command === 'system_player_connect') return [];
          if (command === 'backgrounds_read') {
            const resource = { entry: { kind: 'video', path: 'fixture.mp4', width: 1280, height: 720, bytes: 1, modified: 1 }, url: '/perf-video.mp4', error: null };
            return { app: resource, player: resource };
          }
          if (command === 'music_account_status') return { status: 'unconfigured', configured: false };
          if (command === 'library_list') return { roots: [], tracks: [] };
          if (command === 'playlist_list') return [];
          if (command === 'default_task_file') return '';
          return false;
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    });
    const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
    await page.goto(process.env.WB_LAYOUT_URL || 'http://localhost:1420');
    await page.locator('.primary-rail[data-liquid-glass="ready"]').waitFor();
    await page.waitForFunction(() => {
      const video = document.querySelector('.custom-background-app video');
      return video?.readyState === 4 && !video.paused;
    });
    if (mode === 'rgb') {
      // Diagnostic only: the video still plays; force the original static-background graph.
      await page.locator('.custom-background-app').evaluate(el => el.dataset.kind = 'image');
    }
    await page.waitForFunction(expected => [...document.querySelectorAll('.global-liquid-glass-defs filter')].every(filter =>
      filter.querySelectorAll('feDisplacementMap[in="SourceGraphic"]').length === expected), mode === 'rgb' ? 3 : 1);
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      window.__gaps = []; window.__sampling = true; let last = performance.now();
      const tick = time => { window.__gaps.push(time - last); last = time; if (window.__sampling) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    for (let i = 0; i < 20; i++) {
      await page.locator('.primary-rail .rail-entry').nth(i % 6).hover(); await page.waitForTimeout(80);
    }
    const sample = await page.evaluate(() => {
      window.__sampling = false; const gaps = window.__gaps.filter(x => x > 0).sort((a, b) => a - b);
      return { frames: gaps.length, p50: gaps[Math.floor(gaps.length * .5)], p95: gaps[Math.floor(gaps.length * .95)], max: gaps.at(-1) };
    });
    report.samples.push({ mode, ...sample }); console.log(JSON.stringify({ mode, ...sample }));
    if (index === 1) {
      await page.evaluate(async () => {
        const { player } = await import('/src/lib/player.ts');
        window.__media = { audio: player.audio, source: player.audio.src, paused: player.audio.paused, queue: JSON.stringify(player.queue), video: document.querySelector('.custom-background-app video') };
      });
      for (const theme of ['light', 'dark']) {
        await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
        await page.screenshot({ path: `${output}/dynamic-app-${theme}.png` });
        await page.getByRole('button', { name: '音乐播放器', exact: true }).click();
        await page.locator('.mp-mask:not(.hidden) .mp-bar[data-liquid-glass="ready"]').waitFor();
        await page.waitForFunction(() => {
          const v = document.querySelector('.custom-background-player video');
          return v?.readyState === 4 && !v.paused;
        });
        const playerCheck = await page.evaluate(() => {
          const el = document.querySelector('.mp-bar');
          const id = el.style.getPropertyValue('--liquid-filter').match(/#([^"\)]+)/)[1];
          return { passes: document.getElementById(id).querySelectorAll('feDisplacementMap[in="SourceGraphic"]').length,
            appPaused: document.querySelector('.custom-background-app video').paused,
            playerMuted: document.querySelector('.custom-background-player video').muted };
        });
        assert.equal(playerCheck.passes, 1); assert(playerCheck.appPaused && playerCheck.playerMuted);
        await page.screenshot({ path: `${output}/dynamic-player-${theme}.png` });
        await page.getByRole('button', { name: '收起播放器', exact: true }).click();
        await page.locator('.mp-mask.hidden').waitFor({ state: 'attached' });
        await page.waitForFunction(() => !document.querySelector('.custom-background-app video').paused);
        const preserved = await page.evaluate(async () => {
          const { player } = await import('/src/lib/player.ts'), previous = window.__media;
          return player.audio === previous.audio && player.audio.src === previous.source && player.audio.paused === previous.paused && JSON.stringify(player.queue) === previous.queue && document.querySelector('.custom-background-app video') === previous.video;
        });
        assert(preserved); report.checks.push({ theme, ...playerCheck, preserved });
      }
    }
    await context.close();
  }
  assert.deepEqual(report.errors, []);
} finally {
  await writeFile(`${output}/dynamic-background.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
