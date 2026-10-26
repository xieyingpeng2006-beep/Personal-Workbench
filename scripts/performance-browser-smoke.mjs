// Repeat against the pre-change checkout and candidate. Synthetic IPC only;
// never connects to the desktop WebView or accesses personal data.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_PERF_OUTPUT;
if (!output) throw Error('Set WB_PERF_OUTPUT');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(() => {
  window.__renderDurations = [];
  const renderers = new Map();
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers, inject(renderer) { renderers.set(1, renderer); return 1; }, onCommitFiberUnmount() {},
    onCommitFiberRoot(_id, root) { window.__renderDurations.push(root.current.actualDuration); },
  };
  const date = new Date(), pad = n => String(n).padStart(2, '0');
  const month = `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
  const today = `${month}-${pad(date.getDate())}`;
  localStorage.setItem('wb_agent_open', '0');
  localStorage.setItem('wb_ann_remind_' + today, '1');
  localStorage.setItem('wb_tauri_workbench_v1', JSON.stringify({
    schedule: Array.from({ length: 3000 }, (_, i) => ({ id: `event-${i}`, 标题: `示例日程 ${i}`, 日期: `${month}-${pad(i % 28 + 1)}`, 开始时间: '10:00', 结束时间: '11:00', 全天: false, 地点: '', 备注: '', remind: false })),
    todo: Array.from({ length: 600 }, (_, i) => ({ id: `todo-${i}`, 标题: `示例待办 ${i}`, parent_id: i >= 300 ? `todo-${i - 300}` : '', 截止日期: today, 状态: '待办', 优先级: 'P1', 备注: '', focus: false })),
    txn: Array.from({ length: 1000 }, (_, i) => ({ id: `txn-${i}`, 类型: '支出', 金额: 2, 分类: '吃饭', 账户: '现金', 日期: today, 备注: `示例流水 ${i}` })),
    accounts: [], settings: { budget: 5000, reduceTransparency: false, taskFile: '' },
  }));
  let sequence = 0;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback: () => ++sequence, unregisterCallback() {},
    invoke: async (command, args = {}) => {
      if (command === 'plugin:sql|load') return args.db;
      if (command === 'plugin:sql|select') return [];
      if (command === 'plugin:sql|execute') return { rowsAffected: 1, lastInsertId: 1 };
      if (command === 'plugin:event|listen') return ++sequence;
      if (command === 'system_player_connect') return [];
      if (command === 'backgrounds_read') return { app: null, player: null };
      if (command === 'music_account_status') return { status: 'unconfigured', configured: false };
      if (command === 'default_task_file') return '';
      if (command === 'has_api_key' || command === 'plugin:notification|is_permission_granted') return false;
      return null;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
});
const page = await context.newPage(), errors = [], report = { scenarios: {}, errors };
page.on('pageerror', error => errors.push(error.message));
const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function measure(name, action) {
  const samples = [];
  for (let i = 0; i < 8; i++) {
    await page.evaluate(() => { window.__renderDurations = []; });
    await action(i); await settle();
    samples.push(await page.evaluate(() => window.__renderDurations.reduce((a, b) => a + b, 0)));
  }
  assert(samples.some(value => value > 0), 'React profiling unavailable');
  report.scenarios[name] = { samplesMs: samples, medianMs: [...samples].sort((a, b) => a - b)[4] };
}
try {
  await page.goto(process.env.WB_LAYOUT_URL || 'http://localhost:1420');
  await page.getByRole('navigation', { name: '主入口' }).waitFor();
  await page.locator('.auxiliary-rail[data-liquid-glass="ready"]').waitFor();
  await settle();
  await page.locator('.auxiliary-rail .nav-item').filter({ hasText: '日程' }).click();
  await measure('calendarMode', i => page.getByRole('button', { name: i % 2 ? '月' : '跨月', exact: true }).click());
  await page.keyboard.press('Control+k');
  await measure('searchOnCalendar', i => page.getByPlaceholder('搜索日程 / 待办 / 资金…').fill('示例' + (i % 2 ? '待办' : '')));
  assert.equal(await page.locator('.palette-item').count(), 40);
  await page.keyboard.press('Escape');
  await page.locator('.auxiliary-rail .nav-item').filter({ hasText: '资金' }).click();
  await measure('financeInput', i => page.getByPlaceholder('金额 ¥').fill(String(100 + i)));
  assert.equal(await page.locator('.main .list .item').count(), 1000);
  await page.locator('.auxiliary-rail .nav-item').filter({ hasText: '待办' }).click();
  await measure('todoModes', i => page.getByRole('button', { name: i % 2 ? '清单' : '看板', exact: true }).click());
  assert.equal(await page.locator('.sub-item').count(), 300);
  await page.getByRole('navigation', { name: '主入口' }).getByRole('button', { name: 'Agent', exact: true }).click();
  await measure('agentInput', i => page.locator('.main textarea').fill('hello ' + i));
  assert.equal(errors.length, 0, errors.join('\n'));
} finally {
  await writeFile(`${output}/performance.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report)); await browser.close();
}
