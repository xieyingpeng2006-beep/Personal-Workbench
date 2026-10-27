// Isolated Edge with synthetic application preferences and IPC. No personal data.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_UI_OUTPUT;
if (!output) throw Error('Set WB_UI_OUTPUT');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const dynamic = process.env.WB_SORT_DYNAMIC === '1';
const report = { dynamic, scenarios: [], errors: [] };
const fixtures = [
  ['爱奇艺', '影视'], ['优酷', '影视'], ['腾讯视频', '影视'], ['哔哩哔哩', '影视'],
  ['网易云音乐', '音乐'], ['QQ音乐', '音乐'], ['酷狗音乐', '音乐'],
  ['DeepSeek', 'AI'], ['ChatGPT', 'AI'], ['DeepSeek-Harness', 'AI'],
].map(([name, category], i) => ({ id: `a${i}`, name, category, target: `https://example.com/${i}`, star: i >= 7 }));
async function seed(context, dark) {
  await context.addInitScript(({ fixtures, dark, dynamic }) => {
    if (!localStorage.getItem('wb_apps')) localStorage.setItem('wb_apps', JSON.stringify(fixtures));
    localStorage.setItem('wb_dark', dark ? '1' : '0'); localStorage.setItem('wb_agent_open', '0');
    window.isTauri = true;
    window.__writes = 0; window.__launches = 0; window.__commits = 0;
    const originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) { if (key === 'wb_apps') window.__writes++; return originalSet.call(this, key, value); };
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true, renderers: new Map(), inject(renderer) { this.renderers.set(1, renderer); return 1; },
      onCommitFiberUnmount() {}, onCommitFiberRoot() { window.__commits++; },
    };
    let sequence = 0, background;
    // A checked-in moving clip avoids headless MediaRecorder producing header-only WebM.
    const makeBackground = () => background ||= (async () => {
      const response = await fetch('/whale/anim/ws_work.webm');
      if (!response.ok) throw Error(`Background fixture HTTP ${response.status}`);
      const blob = await response.blob(), url = URL.createObjectURL(blob);
      const probe = document.createElement('video');
      let timer;
      try {
        await new Promise((resolve, reject) => {
          probe.onloadedmetadata = resolve;
          probe.onerror = () => reject(Error('Background fixture cannot decode'));
          timer = setTimeout(() => reject(Error('Background fixture metadata timeout')), 10000);
          probe.preload = 'metadata'; probe.src = url;
        });
        window.__backgroundFixture = { bytes: blob.size, width: probe.videoWidth, height: probe.videoHeight };
        return { entry: { path: 'fixture.webm', kind: 'video', ...window.__backgroundFixture, modified: 1 }, url, error: null };
      } finally {
        clearTimeout(timer); probe.onloadedmetadata = null; probe.onerror = null;
        probe.removeAttribute('src'); probe.load();
      }
    })();
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => ++sequence, unregisterCallback() {},
      invoke: async (command, args = {}) => {
        if (command === 'launch_app') { window.__launches++; return null; }
        if (command === 'plugin:sql|load') return args.db;
        if (command === 'plugin:sql|select' || command === 'system_player_connect') return [];
        if (command === 'plugin:sql|execute') return { rowsAffected: 1, lastInsertId: 1 };
        if (command === 'plugin:event|listen') return ++sequence;
        if (command === 'backgrounds_read') return { app: dynamic ? await makeBackground() : null, player: null };
        if (command === 'music_account_status') return { status: 'unconfigured', configured: false };
        if (command === 'default_task_file') return '';
        return null;
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  }, { fixtures, dark, dynamic });
}
const names = locator => locator.locator('.app-label').allTextContents();
async function waitBackground(page) {
  if (!dynamic) return;
  try { await page.waitForFunction(() => { const video = document.querySelector('.custom-background-app video'); return video?.readyState === 4 && !video.paused && video.currentTime > 0; }); }
  catch (error) {
    console.error('Background readiness', await page.evaluate(() => {
      const video = document.querySelector('.custom-background-app video');
      return { hidden: document.hidden, focused: document.hasFocus(), reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
        fixture: window.__backgroundFixture, container: document.querySelector('.custom-background-app')?.outerHTML.slice(0, 700), readyState: video?.readyState, paused: video?.paused, error: video?.error?.message, notices: document.body.innerText.slice(-1200) };
    }));
    throw error;
  }
}
async function drag(page, from, to, cancel = false) {
  const a = await from.boundingBox(), b = await to.boundingBox();
  const x = a.x + 45, start = a.y + a.height / 2, end = b.y + b.height / 2 + (b.y > a.y ? 4 : -4);
  await page.mouse.move(x, start); await page.mouse.down();
  await page.mouse.move(x, end, { steps: 24 });
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up(); await page.waitForTimeout(210);
}
try {
  for (const dark of [false, true]) for (const width of [1440, 960]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    await seed(context, dark);
    const page = await context.newPage(); page.on('pageerror', e => report.errors.push(e.message));
    await page.goto(process.env.WB_LAYOUT_URL || 'http://localhost:1420');
    await waitBackground(page);
    const rail = page.getByRole('navigation', { name: '主入口' });
    await rail.getByRole('button', { name: '应用', exact: true }).click();
    const movies = page.locator('#app-category-0');
    assert.deepEqual(await names(movies), ['爱奇艺', '哔哩哔哩', '腾讯视频', '优酷']);
    assert.deepEqual(await names(page.locator('#app-category-1')), ['酷狗音乐', 'QQ音乐', '网易云音乐']);
    const list = movies.locator('.sortable-app');
    await drag(page, list.nth(0), list.nth(3));
    assert.deepEqual(await names(movies), ['哔哩哔哩', '腾讯视频', '优酷', '爱奇艺']);
    assert.equal(await page.evaluate(() => window.__writes), 1);
    assert.equal(await page.evaluate(() => window.__launches), 0);
    await page.screenshot({ path: `${output}/${dark ? 'dark' : 'light'}-${width}-apps.png` });
    await drag(page, list.nth(0), list.nth(2), true);
    assert.deepEqual(await names(movies), ['哔哩哔哩', '腾讯视频', '优酷', '爱奇艺']);
    assert.equal(await page.evaluate(() => window.__writes), 1);
    await rail.getByRole('button', { name: '常用应用', exact: true }).click();
    const favorites = page.locator('.sortable-apps.favorites');
    assert.deepEqual(await names(favorites), ['ChatGPT', 'DeepSeek', 'DeepSeek-Harness']);
    await drag(page, favorites.locator('.sortable-app').nth(2), favorites.locator('.sortable-app').nth(0));
    assert.deepEqual(await names(favorites), ['DeepSeek-Harness', 'ChatGPT', 'DeepSeek']);
    await page.reload();
    await waitBackground(page);
    await rail.getByRole('button', { name: '常用应用', exact: true }).click();
    assert.deepEqual(await names(favorites), ['DeepSeek-Harness', 'ChatGPT', 'DeepSeek']);
    await page.screenshot({ path: `${output}/${dark ? 'dark' : 'light'}-${width}-favorites.png` });
    // Tall, wrapped row must be able to move past the final shorter row.
    await drag(page, favorites.locator('.sortable-app').nth(0), favorites.locator('.sortable-app').nth(2));
    assert.deepEqual(await names(favorites), ['ChatGPT', 'DeepSeek', 'DeepSeek-Harness']);
    await page.getByRole('button', { name: '恢复默认排序', exact: true }).click();
    await rail.getByRole('button', { name: '应用', exact: true }).click();
    assert.deepEqual(await names(movies), ['哔哩哔哩', '腾讯视频', '优酷', '爱奇艺']);
    await page.getByRole('button', { name: '恢复默认排序', exact: true }).click();
    assert.deepEqual(await names(movies), ['爱奇艺', '哔哩哔哩', '腾讯视频', '优酷']);
    if (!dark && width === 1440) {
      const grip = page.getByRole('button', { name: '调整爱奇艺顺序', exact: true });
      await grip.focus(); await page.keyboard.press('ArrowDown');
      assert.deepEqual(await names(movies), ['哔哩哔哩', '爱奇艺', '腾讯视频', '优酷']);
      assert.equal(await grip.evaluate(el => el === document.activeElement), true);
      await page.getByRole('button', { name: '恢复默认排序', exact: true }).click();
      await page.evaluate(() => {
        window.__savedSet = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) { if (key === 'wb_apps') throw Error('quota fixture'); return window.__savedSet.call(this, key, value); };
      });
      await drag(page, list.nth(0), list.nth(3));
      assert.deepEqual(await names(movies), ['爱奇艺', '哔哩哔哩', '腾讯视频', '优酷']);
      assert.ok((await page.locator('.toast').textContent()).includes('原设置已保留'));
      await page.evaluate(() => { Storage.prototype.setItem = window.__savedSet; });
      await page.waitForTimeout(2400);
    }
    // Real pointer events, no React commits or storage writes during movement.
    await page.waitForTimeout(200);
    await waitBackground(page);
    await page.evaluate(() => { window.__commits = 0; window.__writes = 0; window.__frames = []; window.__sampling = true;
      let last; function sample(t) { if (last) window.__frames.push(t - last); last = t; if (window.__sampling) requestAnimationFrame(sample); } requestAnimationFrame(sample);
    });
    const first = await list.nth(0).boundingBox(), third = await list.nth(2).boundingBox();
    await page.mouse.move(first.x + 40, first.y + 20); await page.mouse.down();
    await page.mouse.move(first.x + 40, third.y + 22, { steps: 50 });
    const moving = await page.evaluate(() => ({ commits: window.__commits, writes: window.__writes, frames: window.__frames }));
    assert.equal(moving.writes, 0); assert.equal(moving.commits, 0);
    await page.screenshot({ path: `${output}/${dark ? 'dark' : 'light'}-${width}-drag.png` });
    await page.keyboard.press('Escape'); await page.mouse.up();
    await page.evaluate(() => { window.__sampling = false; });
    moving.frames.sort((a, b) => a - b);
    report.scenarios.push({ dark, width, movingCommits: moving.commits, movingWrites: moving.writes,
      frameP95: moving.frames[Math.floor(moving.frames.length * .95)], frameSamples: moving.frames.length });
    // Long list: pointer held near the bottom must keep scrolling without new move events.
    await page.evaluate(() => localStorage.setItem('wb_apps', JSON.stringify(Array.from({ length: 45 }, (_, i) => ({
      id: `long-${i}`, name: `应用 ${String(i).padStart(2, '0')}`, category: '工具', target: 'https://example.com',
    })))));
    await page.reload(); await waitBackground(page); await rail.getByRole('button', { name: '应用', exact: true }).click();
    const nav = page.getByRole('navigation', { name: '应用子项' });
    const n = await nav.boundingBox(), a = await page.locator('.sortable-app').first().boundingBox();
    await page.mouse.move(a.x + 45, a.y + 20); await page.mouse.down();
    await page.mouse.move(a.x + 45, n.y + n.height - 10, { steps: 20 });
    await page.waitForTimeout(650);
    assert.ok(await nav.evaluate(el => el.scrollTop) > 100, 'edge scroll');
    await page.mouse.up(); await page.waitForTimeout(200);
    assert.notEqual((await page.locator('.sortable-app').first().getAttribute('data-app-id')), 'long-0');
    assert.equal(await page.evaluate(() => window.__launches), 0);
    await context.close();
  }
  assert.deepEqual(report.errors, []);
} finally {
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report)); await browser.close();
}
