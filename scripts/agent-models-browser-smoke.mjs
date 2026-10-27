// Isolated Edge, synthetic IPC and usage. No credentials or personal database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_UI_OUTPUT; assert(output); await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const report = { scenarios: [], errors: [] };
try {
  for (const [width, height] of [[1440, 900], [960, 640]]) for (const dark of [false, true]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript(({ dark }) => {
      localStorage.setItem('wb_dark', dark ? '1' : '0'); localStorage.setItem('wb_agent_open', '0');
      const callbacks = new Map(), listeners = new Map(); let sequence = 0;
      window.isTauri = true; window.__requests = []; window.__badCatalog = false;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: callback => { const id = ++sequence; callbacks.set(id, callback); return id; }, unregisterCallback: id => callbacks.delete(id),
        invoke: async (command, args = {}) => {
          if (command === 'plugin:sql|load') return args.db;
          if (command === 'plugin:sql|select') {
            if (args.query.includes('AS week_in')) return [{ calls: 80, token_in: 420000, token_out: 180000, week_in: 70000, week_out: 30000, week_calls: 12, month_in: 210000, month_out: 90000, month_calls: 40 }];
            if (args.query.includes('GROUP BY day')) return Array.from({ length: 30 }, (_, i) => { const day = new Date(); day.setDate(day.getDate() - 29 + i); const label = `${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`; return { day: label, token_in: (i % 6 + 1) * 800, token_out: (i % 4 + 1) * 300, calls: 2 }; });
            return [];
          }
          if (command === 'plugin:sql|execute') return { rowsAffected: 1, lastInsertId: 1 };
          if (command === 'plugin:event|listen') { listeners.set(args.event, args.handler); return ++sequence; }
          if (command === 'backgrounds_read') return { app: null, player: null };
          if (command === 'has_api_key') return true;
          if (command === 'deepseek_models') {
            if (window.__badCatalog) throw Error('synthetic unavailable');
            return [ { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', input_modalities: ['text', 'image'], effort: { supported_levels: ['low', 'high', 'max'] } }, { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', input_modalities: ['text'], effort: { supported_levels: ['low', 'high', 'max'] } } ];
          }
          if (command === 'chat_stream') {
            window.__requests.push(args);
            setTimeout(() => callbacks.get(listeners.get('agent-done'))?.({ event: 'agent-done', id: 1, payload: { requestId: args.requestId, content: '模型与思考强度已生效。', reasoning_content: 'synthetic context', tool_calls: [], usage: { token_in: 80, token_out: 30 } } }), 200);
          }
          if (command === 'system_player_connect') return [];
          return null;
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    }, { dark });
    const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
    await page.goto('http://localhost:1420');
    // The independently draggable desktop pet can cover controls; exclude it from this fixture.
    await page.addStyleTag({ content: '.pet-wrap{display:none!important}' });
    await page.getByRole('navigation', { name: '主入口' }).getByRole('button', { name: 'Agent', exact: true }).click();
    await page.getByLabel('Agent 模型').selectOption('deepseek-v4-pro');
    await page.getByLabel('思考强度').selectOption('high');
    await page.getByRole('textbox').fill('测试模型设置'); await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.getByText('模型与思考强度已生效。', { exact: true }).waitFor();
    const request = await page.evaluate(() => window.__requests[0].options);
    assert.deepEqual(request, { model: 'deepseek-v4-pro', effort: 'high' });
    await page.getByRole('button', { name: /Token 用量/ }).click();
    assert.equal(await page.locator('.agent-usage-column').count(), 7);
    await page.screenshot({ path: `${output}/${dark ? 'dark' : 'light'}-${width}-agent.png` });
    await page.getByRole('button', { name: '30 天', exact: true }).click();
    assert.equal(await page.locator('.agent-usage-column').count(), 30);
    assert.equal(await page.locator('.agent-usage-total strong').last().textContent(), '600,000');
    await page.evaluate(() => window.__badCatalog = true);
    await page.getByRole('button', { name: '刷新', exact: true }).click();
    await page.getByText('模型目录暂未刷新，保留当前选择').waitFor();
    assert.equal(await page.getByLabel('Agent 模型').inputValue(), 'deepseek-v4-pro');
    await page.getByRole('navigation', { name: '主入口' }).getByRole('button', { name: '设置', exact: true }).click();
    await page.locator('.agent-usage-total').first().waitFor();
    await page.locator('.agent-usage-panel').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${output}/${dark ? 'dark' : 'light'}-${width}-settings.png` });
    assert.equal(await page.getByText('估算费用', { exact: true }).count(), 0);
    await page.getByTitle('Agent 抽屉', { exact: true }).click();
    const drawer = page.locator('.agent-drawer');
    await drawer.getByRole('button', { name: /Token 用量/ }).click();
    await drawer.getByRole('button', { name: '30 天', exact: true }).click();
    const overflow = await drawer.locator('.agent-chat').evaluate(el => el.scrollWidth > el.clientWidth + 1);
    assert.equal(overflow, false);
    const composer = await drawer.getByRole('textbox').boundingBox();
    assert(composer.width > 260 && composer.height <= 50, 'empty composer remains wide and compact');
    await page.screenshot({ path: `${output}/${dark ? 'dark' : 'light'}-${width}-drawer.png` });
    assert.equal(await drawer.getByLabel('Agent 模型').inputValue(), 'deepseek-v4-pro');
    await page.reload();
    await page.getByRole('navigation', { name: '主入口' }).getByRole('button', { name: 'Agent', exact: true }).click();
    assert.equal(await page.getByLabel('思考强度').inputValue(), 'high');
    report.scenarios.push({ width, height, dark, request, drawerOverflow: overflow, persisted: true });
    await context.close();
  }
  assert.deepEqual(report.errors, []);
} finally { await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2)); await browser.close(); }
