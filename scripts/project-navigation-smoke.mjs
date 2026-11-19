import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { installAgentFixture } from './agent-browser-fixture.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_UI_OUTPUT;
assert(output, 'Set WB_UI_OUTPUT to a QA evidence directory');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const report = { screens: [], errors: [] };
try {
  for (const [width, height] of [[1440, 900], [960, 640]]) for (const dark of [false, true]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    await context.addInitScript(installAgentFixture, { dark });
    await context.addInitScript(() => { localStorage.setItem('wb_agent_open', '0'); });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => report.errors.push(error.message));
    await page.goto(process.env.WB_UI_URL || 'http://127.0.0.1:1420');
    const rail = page.getByRole('navigation', { name: '主入口' });
    const button = (root, name) => root.getByRole('button', { name, exact: true });
    const capture = async (name, marker) => {
      await marker.waitFor({ state: 'visible' });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: viewport overflow`);
      const theme = dark ? 'dark' : 'light';
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      await page.screenshot({ path: `${output}/${width}-${theme}-${name}.png` });
      report.screens.push({ width, height, theme, name });
    };
    for (const name of ['今日', '日程', '24h时间安排', '待办', '资金', '任务计划', '复盘']) {
      const nav = page.getByRole('navigation', { name: '工作台子项' });
      if (!(await nav.isVisible())) await button(rail, '工作台').click();
      await button(nav, name).click();
      await capture(name, page.getByRole('heading', { name, exact: true, level: 1 }));
      if (name === '24h时间安排') {
        await button(page.getByRole('group', { name: '时间安排视图' }), '周').click();
        await capture('24h周视图', button(page, '下一周'));
      }
    }
    for (const name of ['常用应用', '应用']) {
      await button(rail, name).click();
      await capture(name, page.getByRole('navigation', { name: `${name}子项` }));
    }
    for (const name of ['设置', 'Agent']) {
      await button(rail, name).click();
      await capture(name, page.getByRole('heading', { name, level: 1, exact: true }));
    }
    const head = page.locator('.agent-panel-head');
    await button(head, '自定义版 · API').click();
    await capture('Chat', head.getByRole('group', { name: 'Chat 通道' }));
    await button(head, 'Work').click();
    await capture('Work', head.getByRole('group', { name: 'Work 通道' }));
    await button(rail, '音乐播放器').click();
    for (const name of ['本地曲库', '网易云', '酷狗', 'QQ音乐']) {
      const tab = button(page.locator('.mp-tabs'), name);
      await tab.click();
      assert.equal(await tab.getAttribute('aria-pressed'), 'true');
      await capture(name, tab);
    }
    await context.close();
  }
  assert.deepEqual(report.errors, []);
} finally {
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  console.log(`${report.screens.length} screens; ${report.errors.length} page errors`, report.errors);
  await browser.close();
}
