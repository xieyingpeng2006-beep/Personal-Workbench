// Synthetic browser IPC and data only. Checks recovery UI at desktop/minimum sizes.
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
      const state = { schedule: [], todo: [{ id: 't', 标题: '检查任务文件', 截止日期: '2026/1/2', 优先级: 'P2', 状态: '待办', 备注: '', parent_id: '', focus: false }], txn: [{ id: 'tx', 类型: '支出', 金额: -20, 分类: '测试', 账户: '导入', 日期: '2026-1-2', 备注: '旧导入记录' }], accounts: [{ id: 'cash', name: '现金', type: '现金', balance: 100, archived: false }], settings: { budget: 0, reduceTransparency: false, taskFile: 'fixture.md' } };
      localStorage.setItem('wb_tauri_workbench_v1', JSON.stringify(state));
      localStorage.setItem('wb_dark', dark ? '1' : '0'); localStorage.setItem('wb_agent_open', '0');
      let sequence = 0, disk = '# Tasks\r\n- [ ] first\r\n- [ ] second\r\n';
      window.isTauri = true; window.__failWrite = false; window.__committed = [];
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => ++sequence, unregisterCallback() {},
        invoke: async (command, args = {}) => {
          if (command === 'plugin:sql|load') return args.db;
          if (command === 'plugin:sql|select' || command === 'system_player_connect') return [];
          if (command === 'execute_transaction') { if (window.__failWrite) throw Error('synthetic disk failure'); window.__committed.push(args.statements); return null; }
          if (command === 'plugin:sql|execute') return { rowsAffected: 1, lastInsertId: 1 };
          if (command === 'plugin:event|listen') return ++sequence;
          if (command === 'backgrounds_read') return { app: null, player: null };
          if (command === 'has_api_key' || command === 'plugin:notification|is_permission_granted') return false;
          if (command === 'read_file') return disk;
          if (command === 'write_file') { if (args.expectedContent !== disk) throw Error('external conflict'); disk = args.content; return; }
          return null;
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    }, { dark });
    const page = await context.newPage(); page.on('pageerror', e => report.errors.push(e.message));
    await page.goto(process.env.WB_UI_URL || 'http://127.0.0.1:1420');
    await page.getByRole('navigation', { name: '主入口' }).getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '检查', exact: true }).click();
    await page.getByText('可修复 3 处，需核对 0 处。建议先导出业务备份。', { exact: true }).waitFor();
    await page.screenshot({ path: `${output}/${dark ? 'dark' : 'light'}-${width}-repair.png`, fullPage: true });
    await page.getByRole('button', { name: '应用以上修复' }).click();
    await page.getByText('已修复 3 处旧数据格式', { exact: true }).waitFor();
    await page.getByRole('button', { name: '检查', exact: true }).click();
    await page.getByText('可修复 0 处，需核对 0 处。建议先导出业务备份。', { exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭预览' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出', exact: true }).first().click()]);
    const stream = await download.createReadStream(); const chunks = []; for await (const chunk of stream) chunks.push(chunk);
    const backup = JSON.parse(Buffer.concat(chunks).toString()); assert.equal(backup.accounts[0].balance, 100); assert.equal(backup.txn[0].金额, 20);
    await page.evaluate(() => { window.__failWrite = true; });
    page.on('dialog', dialog => dialog.accept());
    await page.locator('#backupImportFile').setInputFiles({ name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...backup, accounts: [] })) });
    await page.getByText(/恢复失败，原数据已保留/).waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('wb_tauri_workbench_v1')).accounts.length), 1);
    await page.evaluate(() => { window.__failWrite = false; });
    await page.locator('#backupImportFile').setInputFiles({ name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await page.getByText('业务备份已恢复', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const row = page.locator('.setting-row').filter({ hasText: '业务 JSON 备份' });
    assert.equal(await row.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
    await page.screenshot({ path: `${output}/${dark ? 'dark' : 'light'}-${width}-settings.png`, fullPage: true });
    report.scenarios.push({ width, height, dark, repair: true, backup: true, failedRestorePreservesData: true, overflow: false });
    await context.close();
  }
  assert.deepEqual(report.errors, []);
} finally { await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)); await browser.close(); }
