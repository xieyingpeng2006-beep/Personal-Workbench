// Uses the app's existing Rust-owned key against DeepSeek only. No business data in prompts.
// Makes two small Flash tool-loop requests; only aggregate test deltas are reported.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_UI_OUTPUT; assert(output); await mkdir(output, { recursive: true });
const browser = await chromium.connectOverCDP(process.env.WB_NATIVE_CDP || 'http://127.0.0.1:19228');
const pages = browser.contexts().flatMap(c => c.pages());
const page = pages.find(p => p.url().startsWith('http://localhost:1420')) ?? pages.find(p => p.url().startsWith('edge-error:'));
assert(page, 'development WebView must be open');
await page.goto('http://localhost:1420');
await page.locator('.primary-rail').waitFor();
await page.waitForFunction(async () => (await import('/src/lib/db.ts')).isDbReady());
const report = await page.evaluate(async () => {
  const { invoke } = await import('/node_modules/@tauri-apps/api/core.js');
  const { listen } = await import('/node_modules/@tauri-apps/api/event.js');
  const { getUsageDashboard } = await import('/src/lib/db.ts');
  if (!await invoke('has_api_key')) return { skipped: 'No configured key' };
  const models = await invoke('deepseek_models');
  const before = await getUsageDashboard();
  const run = async (messages, tools) => {
    const requestId = crypto.randomUUID();
    let resolve, reject, timer;
    const completed = new Promise((a, b) => { resolve = a; reject = b; });
    const offDone = await listen('agent-done', e => { if (e.payload.requestId === requestId) resolve(e.payload); });
    const offError = await listen('agent-error', e => { if (e.payload.requestId === requestId) reject(Error('Native stream failed')); });
    try {
      timer = setTimeout(() => { void invoke('cancel_request', { requestId }); reject(Error('Native smoke timeout')); }, 150000);
      const [result] = await Promise.all([completed, invoke('chat_stream', { requestId, messages, tools, options: { model: 'deepseek-flash', effort: 'low' } })]);
      if (result.usage_warning) throw Error(result.usage_warning);
      return result;
    } finally { clearTimeout(timer); offDone(); offError(); }
  };
  const tools = [{ type: 'function', function: { name: 'get_test_value', description: 'Return the synthetic test number.', parameters: { type: 'object', properties: {}, required: [] } } }];
  const messages = [{ role: 'system', content: '这是独立接口验证。不要访问任何业务数据。' }, { role: 'user', content: '必须调用 get_test_value 一次，然后只回复它返回的数字。' }];
  const first = await run(messages, tools);
  if (first.tool_calls.length !== 1 || first.tool_calls[0].function.name !== 'get_test_value') throw Error('Expected synthetic tool call');
  messages.push({ role: 'assistant', content: first.content || null, reasoning_content: first.reasoning_content, tool_calls: first.tool_calls });
  messages.push({ role: 'tool', tool_call_id: first.tool_calls[0].id, content: '{"value":7}' });
  const second = await run(messages, tools);
  if (second.tool_calls.length || !second.content.includes('7')) throw Error('Expected final test answer');
  const after = await getUsageDashboard();
  return { modelIds: models.map(m => m.id), modelNames: models.map(m => m.name || m.id),
    flashLowToolLoop: true, reasoningContextPresent: !!first.reasoning_content,
    completedCalls: after.total.calls - before.total.calls,
    tokenDelta: after.total.token_in + after.total.token_out - before.total.token_in - before.total.token_out,
    expectedTokens: first.usage.token_in + first.usage.token_out + second.usage.token_in + second.usage.token_out,
    model: second.model, effort: second.effort };
});
await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
if (!report.skipped) { assert(report.flashLowToolLoop && report.reasoningContextPresent); assert.equal(report.completedCalls, 2); assert.equal(report.tokenDelta, report.expectedTokens); }
// Leave the user's application running; do not call browser.close() on its WebView.
process.exit(0);
