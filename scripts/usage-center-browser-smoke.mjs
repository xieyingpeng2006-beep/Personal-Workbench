import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { installAgentFixture } from "./agent-browser-fixture.mjs";

const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || "playwright");
const output = process.env.WB_UI_OUTPUT;
assert(output, "Set WB_UI_OUTPUT to an evidence directory");
await mkdir(output, { recursive: true });

const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE llm_usage (id TEXT PRIMARY KEY, model TEXT, profile TEXT, token_in INTEGER, token_out INTEGER, latency_ms INTEGER, created_at INTEGER)");
const insert = db.prepare("INSERT INTO llm_usage VALUES (?,?,?,?,?,?,?)");
for (let i = 0; i < 27; i++) {
  const day = new Date();
  day.setDate(day.getDate() - i % 13);
  day.setHours(0, 0, 0, 0);
  insert.run(String(i), i % 3 === 0 ? "kimi/kimi-k2" : "deepseek-flash", "low", 1000 + i, 250, 150 + i, +day);
}
insert.run("old", "glm/archived", "high", 5, 2, 200, Date.now() - 60 * 86400000);
insert.run("future", "qwen/future", "high", 5, 2, 200, Date.now() + 3 * 86400000);

function quotaFixture() {
  const original = window.__TAURI_INTERNALS__.invoke;
  const now = new Date().toISOString();
  const providers = ["deepseek", "kimi", "glm", "qwen", "codex", "grok"].map(provider => {
    const cli = ["codex", "grok"].includes(provider);
    const active = ["deepseek", "codex", "qwen"].includes(provider);
    return { provider, displayName: provider, kind: cli ? "cli" : "api_key", health: active ? "normal" : "offline",
      credentialConfigured: active && !cli, snapshot: { provider, displayName: provider,
        status: active ? "ok" : "not_configured", source: cli ? "cli" : "official_api",
        lastUpdated: active ? now : undefined,
        monetaryBalances: provider === "deepseek" ? [{ currency: "CNY", available: 56.78, granted: 16.78, cash: 40 }, { currency: "USD", available: 3.21 }] : [],
        quotaWindows: cli && active ? [{ id: "weekly", label: "每周", remainingPercent: 81, windowMinutes: 10080, resetAt: now }] : [],
      },
    };
  });
  const rules = providers.map(({provider}) => ({ provider, id: provider, threshold: 15, operator: "lt", enabled: true, cooldownMinutes: 30, metric: "balance.available" }));
  const fixture = { providers, monitors: {}, nextRefresh: {}, rules, events: [{ id: 1, message: "DeepSeek 当前 3.21 USD，阈值 20 USD", createdAt: now }] };
  window.quotaTest = { calls: [], error: false, failCredential: false, empty: false, fixture };
  window.__TAURI_INTERNALS__.invoke = async (command, args = {}) => {
    if (command === "plugin:sql|select" && args.query.includes("FROM llm_usage") && !args.query.includes("AS week_in") && !args.query.includes("GROUP BY day")) {
      return window.quotaTest.empty ? [] : window.queryUsage(args.query, args.values);
    }
    if (!command.startsWith("quota_")) return original(command, args);
    window.quotaTest.calls.push(command);
    const item = providers.find(p => p.provider === args.provider);
    switch (command) {
      case "quota_overview":
        if (window.quotaTest.error) throw { message: "合成读取失败" };
        return structuredClone(fixture);
      case "quota_refresh":
        item.health = "error";
        item.snapshot.source = "local_cache";
        item.snapshot.status = "error";
        item.snapshot.error = { code: "NETWORK", message: "合成网络失败", retryable: true };
        window.__emit("quota-updated", args.provider);
        return;
      case "quota_monitor":
        fixture.monitors[args.provider] = args.enabled;
        return;
      case "quota_history": {
        const summary = { delta: -4.2, spend: 4.2, averageDailySpend: 1.4, estimatedExhaustion: now };
        return { provider: args.provider, currency: "CNY", day: summary, week: summary, month: summary,
          series: [63, 56, 59, 56.78].map((available,i) => ({ available, currency: "CNY", recordedAt: new Date(Date.now() - (4-i)*3600000).toISOString() })), quotas: [] };
      }
      case "quota_rule":
        Object.assign(rules.find(r => r.id === args.id), { threshold: args.threshold, enabled: args.enabled });
        return;
      case "quota_credential":
        if (window.quotaTest.failCredential) throw {message: "合成凭据保存失败"};
        item[args.slot === "coding" ? "codingConfigured" : "accountConfigured"] = args.secret != null;
        return;
    }
  };
}

const browser = await chromium.launch({ channel: "msedge", headless: true });
const report = [];
try {
  for (const [width, height] of [[1440, 900], [960, 640], [720, 510]]) for (const dark of [false, true]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.exposeBinding("queryUsage", (_, query, values) => {
      const bindings = Object.fromEntries(values.map((value, index) => ["$" + (index + 1), value]));
      return db.prepare(query).all(bindings);
    });
    await context.addInitScript(({ source, dark }) => {
      // Keep both fixture installers in a single init script to enforce order.
      (0, eval)(source[0])({ dark });
      localStorage.setItem("wb_agent_open", "0");
      (0, eval)(source[1])();
    }, { source: ["(" + installAgentFixture + ")", "(" + quotaFixture + ")"], dark });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(process.env.WB_UI_URL || "http://127.0.0.1:1423");
    const rail = page.getByRole("navigation", { name: "主入口", exact: true });
    const entry = rail.getByRole("button", { name: "用量中心", exact: true });
    await entry.click();
    assert.equal(await entry.getAttribute("aria-current"), "page");
    const layout = await rail.locator(".rail-entry").evaluateAll(nodes => nodes.map(node => {
      const button = node.getBoundingClientRect();
      const glyph = node.querySelector("svg, img").getBoundingClientRect();
      return { x: button.x, y: button.y, width: button.width, height: button.height,
        dx: Math.abs(glyph.x + glyph.width / 2 - button.x - button.width / 2),
        dy: Math.abs(glyph.y + glyph.height / 2 - button.y - button.height / 2) };
    }));
    assert.equal(layout.length, 7);
    const [base, second] = layout;
    for (let i = 0; i < layout.length; i++) {
      const item = layout[i];
      assert.equal(item.x, base.x);
      assert.equal(item.width, base.width);
      assert.equal(item.height, base.height);
      assert(Math.abs(item.y - base.y - i * (second.y - base.y)) < 1);
      assert(item.dx < 1 && item.dy < 1, JSON.stringify(item));
    }
    const center = page.getByRole("region", { name: "用量中心", exact: true });
    const tabs = center.getByRole("navigation", { name: "用量中心页面" });
    const selectPage = name => tabs.getByRole("button", { name, exact: true }).click();
    const metrics = center.locator(".uc-metrics");
    await metrics.getByText("34,101", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.quotaTest.calls), [], "Local tab must not query quota IPC");
    const prefix = output + "/" + (dark ? "dark" : "light") + "-" + width;
    await page.screenshot({ path: prefix + "-local.png" });
    const overflow = await center.evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth }));
    assert(overflow.scroll <= overflow.width + 1, JSON.stringify(overflow));
    await center.getByRole("button", { name: "下一页", exact: true }).click();
    await center.getByText("2 / 2", { exact: true }).waitFor();
    assert.equal(await center.locator('[aria-label="调用明细表"] tbody tr').count(), 2);
    await center.getByLabel("服务商", { exact: true }).selectOption("kimi");
    await metrics.getByText("11,358", { exact: true }).waitFor();
    await center.getByLabel("模型", { exact: true }).selectOption("kimi/kimi-k2");
    const download = page.waitForEvent("download");
    await center.getByRole("button", { name: "导出模型汇总 CSV" }).click();
    const csv = await readFile(await (await download).path(), "utf8");
    assert.match(csv, /"Kimi","kimi-k2","9","9108","2250","11358"/);
    await center.getByRole("button", { name: "自定义", exact: true }).click();
    await center.getByLabel("起始日期").fill("2000-01-01");
    await center.getByRole("alert").getByText("请选择有效日期，最多 366 天").waitFor();
    await center.getByRole("button", { name: "近 7 天", exact: true }).click();
    await page.evaluate(() => { window.quotaTest.empty = true; window.__emit("llm-usage-updated"); });
    await center.getByText("此范围内还没有 Token 记录。").waitFor();
    await page.screenshot({ path: prefix + "-empty.png" });

    await page.evaluate(() => { window.quotaTest.error = true; });
    await selectPage("服务商额度");
    await center.getByText("合成读取失败", { exact: false }).waitFor();
    await page.evaluate(() => { window.quotaTest.error = false; });
    await center.getByRole("button", { name: "重试读取" }).click();
    await center.getByText("56.78 CNY", { exact: true }).waitFor();
    await page.screenshot({ path: prefix + "-providers.png" });
    await center.getByRole("checkbox", { name: "自动监测" }).check();
    await center.getByText("等待后台检查").waitFor();
    await center.getByRole("button", { name: "刷新此服务商" }).click();
    await center.getByText("合成网络失败").waitFor();
    assert(await center.getByText("56.78 CNY", { exact: true }).isVisible());
    await center.getByRole("button", { name: /Codex/ }).click();
    await center.getByRole("progressbar", { name: "每周 剩余额度" }).waitFor();
    await page.screenshot({ path: prefix + "-quota.png" });

    await selectPage("额度历史");
    await center.getByRole("img", { name: /可用余额走势/ }).waitFor();
    await page.screenshot({ path: prefix + "-history.png" });
    await selectPage("提醒规则");
    const rule = center.getByLabel("DeepSeek 提醒阈值");
    await rule.fill("22");
    await rule.locator("xpath=ancestor::form").getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText("已保存。", { exact: true }).waitFor();
    assert.equal(await rule.inputValue(), "22");
    await page.screenshot({ path: prefix + "-alerts.png" });

    await selectPage("凭据管理");
    const key = center.getByLabel("Coding Plan Key", { exact: true });
    const save = key.locator("xpath=ancestor::form").getByRole("button", { name: "加密保存" });
    await page.evaluate(() => { window.quotaTest.failCredential = true; });
    await key.fill("fixture-only-key");
    await save.click();
    await page.getByText("合成凭据保存失败").waitFor();
    assert.equal(await key.inputValue(), "fixture-only-key");
    await page.evaluate(() => { window.quotaTest.failCredential = false; });
    await save.click();
    await page.getByText("已保存。", { exact: true }).waitFor();
    assert.equal(await key.inputValue(), "");
    await page.screenshot({ path: prefix + "-settings.png" });
    assert.deepEqual(errors, []);
    report.push({ width, height, dark, rail: layout, overflow, pages: 7 });
    await context.close();
  }
} finally {
  await browser.close();
  db.close();
  await writeFile(output + "/report.json", JSON.stringify(report, null, 2));
}
console.log("Verified", report.length, "layout variants and", report.length * 7, "screenshots");
