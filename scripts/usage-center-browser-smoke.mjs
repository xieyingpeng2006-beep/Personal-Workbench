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
  const reset = new Date(Date.now() + 90 * 60_000).toISOString();
  const providers = ["deepseek", "kimi", "glm", "qwen", "codex", "grok"].map(provider => {
    const cli = ["codex", "grok"].includes(provider);
    const active = ["deepseek", "codex", "grok", "qwen"].includes(provider);
    return { provider, displayName: provider, kind: cli ? "cli" : "api_key", health: active ? "normal" : "offline",
      credentialConfigured: active && !cli, snapshot: { provider, displayName: provider,
        status: active ? "ok" : "not_configured", source: cli ? "cli" : "official_api",
        lastUpdated: active ? now : undefined,
        monetaryBalances: provider === "deepseek" ? [{ currency: "CNY", available: 56.78, granted: 16.78, cash: 40 }, { currency: "USD", available: 3.21 }] : provider === "codex" ? [{ currency: "Credits", kind: "credits", available: 25 }] : [],
        quotaWindows: provider === "codex" ? [
          { id: "primary", label: "5 小时", usedPercent: 30, windowMinutes: 300, resetAt: reset },
          { id: "weekly", label: "每周", usedPercent: 75, windowMinutes: 10080, resetAt: reset },
        ] : provider === "grok" ? [
          // The legacy response can explicitly carry a monthly window whose billing bucket is unknown.
          { id: "credits", label: "每月额度", usedPercent: 93, resetAt: reset },
        ] : [],
      },
    };
  });
  const rules = providers.map(({provider}) => ({ provider, id: provider, threshold: 15, operator: "lt", enabled: true, cooldownMinutes: 30, metric: "balance.available" }));
  const fixture = { providers, monitors: {}, nextRefresh: {}, rules, events: [{ id: 1, message: "DeepSeek 当前 3.21 USD，阈值 20 USD", createdAt: now }] };
  window.quotaTest = { calls: [], error: false, failCredential: false, empty: false, delayUsage: false, loginProviders: [], fixture };
  window.__TAURI_INTERNALS__.invoke = async (command, args = {}) => {
    if (command === "plugin:sql|select" && args.query.includes("FROM llm_usage") && !args.query.includes("AS week_in") && !args.query.includes("GROUP BY day")) {
      if (window.quotaTest.delayUsage) await new Promise(resolve => setTimeout(resolve, 500));
      return window.quotaTest.empty ? [] : window.queryUsage(args.query, args.values);
    }
    if (command === "backgrounds_read") {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="#173843"/><stop offset="1" stop-color="#4e96a7"/></linearGradient></defs><path fill="url(#sky)" d="M0 0h1440v900H0z"/><path fill="#a4bfaf" d="m0 605 260-95 330 195 320-155 530 125v225H0z"/></svg>';
      return { app: { entry: { path: "synthetic.svg", kind: "image", width: 1440, height: 900, bytes: svg.length, modified: 0 }, url: "data:image/svg+xml," + encodeURIComponent(svg), error: null }, player: null };
    }
    if (!command.startsWith("quota_")) return original(command, args);
    window.quotaTest.calls.push(command);
    const item = providers.find(p => p.provider === args.provider);
    switch (command) {
      case "quota_cli_status": return { installed: args.provider === "codex", authFile: args.provider === "codex", canLaunch: true };
      case "quota_cli_login": window.quotaTest.loginProviders.push(args.provider); return;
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
        if (args.slot === "coding") item.codingRegion = args.region;
        return;
    }
  };
}

const browser = await chromium.launch({ channel: "msedge", headless: true });
const report = [];
try {
  for (const [width, height] of [[2048, 1152], [1440, 900], [960, 640], [720, 510]]) for (const dark of [false, true]) {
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
    await page.waitForFunction(() => document.querySelector(".custom-background-app img")?.naturalWidth > 0);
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
    const titleBounds = await tabs.boundingBox();
    const headBounds = await center.locator(".uc-page-head").boundingBox();
    const shellBounds = await center.boundingBox();
    assert(headBounds.x - shellBounds.x < 48 && shellBounds.width - headBounds.width < 96, "Content should use the available width");
    assert(Math.abs(titleBounds.x - headBounds.x) < 1 && Math.abs(titleBounds.width - headBounds.width) < 1);
    const heading = center.locator(".uc-heading");
    const scroll = center.locator(".uc-scroll");
    const selectPage = async name => {
      await tabs.getByRole("button", { name, exact: true }).click();
      const next = await tabs.boundingBox();
      assert(Math.abs(next.x - titleBounds.x) < 1 && Math.abs(next.y - titleBounds.y) < 1);
      const head = await center.locator(".uc-page-head").boundingBox();
      assert(Math.abs(head.x - headBounds.x) < 1 && Math.abs(head.y - headBounds.y) < 1);
      assert(Math.abs(head.width - headBounds.width) < 1);
      const headingBox = await heading.boundingBox();
      assert(Math.abs(headingBox.x - head.x) < 1 && Math.abs(headingBox.width - head.width) < 1);
      assert.equal(await scroll.evaluate(el => el.scrollTop), 0, "Each tab starts at its content header");
      assert.equal(await page.evaluate(() => window.scrollY), 0, "The app shell must not jump");
    };
    const metrics = center.locator(".uc-metrics");
    await metrics.getByText("34,101", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.quotaTest.calls), [], "Local tab must not query quota IPC");
    const prefix = output + "/" + (dark ? "dark" : "light") + "-" + width;
    await page.screenshot({ path: prefix + "-local.png" });
    const overflow = await center.evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth }));
    assert(overflow.scroll <= overflow.width + 1, JSON.stringify(overflow));
    const preview = center.locator('[aria-label="最近调用表"] tbody tr');
    assert.equal(await preview.count(), 6);
    const openDetails = center.getByRole("button", { name: "查看全部调用", exact: true });
    await openDetails.click();
    const details = page.getByRole("dialog", { name: "全部调用明细", exact: true });
    const allRows = details.locator("tbody tr");
    await details.getByText("第 1–25 条 · 共 27 条").waitFor();
    assert.equal(await allRows.count(), 25);
    const box = await details.boundingBox();
    assert(Math.abs(box.x + box.width / 2 - width / 2) < 1 && Math.abs(box.y + box.height / 2 - height / 2) < 1);
    assert.equal(await details.evaluate(el => el.matches(":modal")), true);
    await page.keyboard.press("Control+Shift+M");
    assert(await details.isVisible(), "Background page shortcuts should pause inside the dialog");
    const pageBeforeClose = await scroll.evaluate(el => el.scrollTop);
    await page.screenshot({ path: prefix + "-details.png" });
    await details.getByRole("button", { name: "下一页", exact: true }).click();
    await details.getByText("第 26–27 条 · 共 27 条").waitFor();
    assert.equal(await allRows.count(), 2);
    await page.keyboard.press("Escape");
    await details.waitFor({ state: "hidden" });
    assert(await openDetails.evaluate(el => el === document.activeElement));
    assert.equal(await scroll.evaluate(el => el.scrollTop), pageBeforeClose);
    await page.evaluate(() => { window.quotaTest.delayUsage = true; });
    await center.getByLabel("服务商", { exact: true }).selectOption("kimi");
    await center.getByText("正在更新筛选结果…").waitFor();
    assert(await metrics.getByText("34,101", { exact: true }).isVisible());
    assert(await center.getByRole("button", { name: "导出模型汇总 CSV" }).isDisabled());
    await page.evaluate(() => { window.quotaTest.delayUsage = false; });
    await metrics.getByText("11,358", { exact: true }).waitFor();
    await center.getByLabel("模型", { exact: true }).selectOption("kimi/kimi-k2");
    const download = page.waitForEvent("download");
    await center.getByRole("button", { name: "导出模型汇总 CSV" }).click();
    const csv = await readFile(await (await download).path(), "utf8");
    assert.match(csv, /"月之暗面Kimi","kimi-k2","9","9108","2250","11358"/);
    await openDetails.click();
    await details.getByText("第 1–9 条 · 共 9 条").waitFor();
    assert.equal(await allRows.filter({ hasText: "kimi-k2" }).count(), 9);
    assert.match(await details.locator(".uc-entry-scope").textContent(), /月之暗面Kimi · kimi-k2/);
    await details.getByRole("button", { name: "关闭调用明细" }).click();
    await details.waitFor({ state: "hidden" });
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
    const subscription = center.getByRole("region", { name: "订阅额度", exact: true });
    for (const [period, tone, used] of [["5 小时", "green", 30], ["每周", "yellow", 75]]) {
      const bar = subscription.getByRole("progressbar", { name: `${period} 已用额度` });
      await bar.waitFor();
      assert.equal(await bar.getAttribute("data-tone"), tone);
      assert.equal(await bar.getAttribute("value"), String(used));
    }
    assert.equal(await subscription.getByText("重置卡", { exact: true }).count(), 2);
    assert.equal(await subscription.getByRole("progressbar", { name: /每月/ }).count(), 0);
    const tones = await subscription.locator("progress").evaluateAll(bars =>
      bars.map(bar => getComputedStyle(bar).getPropertyValue("--uc-progress-color").trim()));
    assert.equal(new Set(tones).size, 2);
    const weekly = subscription.getByRole("progressbar", { name: "每周 已用额度" });
    await page.evaluate(() => {
      const codex = window.quotaTest.fixture.providers.find(item => item.provider === "codex");
      codex.snapshot.quotaWindows.find(window => window.id === "weekly").usedPercent = 91;
      window.__emit("quota-updated", "codex");
    });
    await subscription.locator('progress[aria-label="每周 已用额度"][data-tone="red"]').waitFor();
    assert.equal(await weekly.getAttribute("value"), "91");
    assert(!tones.includes(await weekly.evaluate(el => getComputedStyle(el).getPropertyValue("--uc-progress-color").trim())));
    await page.evaluate(() => {
      const codex = window.quotaTest.fixture.providers.find(item => item.provider === "codex");
      codex.snapshot.quotaWindows.find(window => window.id === "weekly").usedPercent = 75;
      window.__emit("quota-updated", "codex");
    });
    await subscription.locator('progress[aria-label="每周 已用额度"][data-tone="yellow"]').waitFor();
    await center.getByRole("region", { name: "额外 Credits" }).getByText("25 Credits").waitFor();
    await center.getByRole("region", { name: "API Key 与按量用量" }).getByRole("button", { name: "OpenAI API 用量" }).waitFor();
    await center.getByRole("region", { name: "订阅额度", exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: prefix + "-quota.png" });
    for (const name of ["Grok", "月之暗面Kimi", "千问Qwen", "深度求索DeepSeek"]) {
      await center.getByRole("group", { name: "选择服务商" }).getByRole("button", { name: new RegExp(name) }).click();
      assert.equal(await center.getByRole("region", { name: "订阅额度", exact: true }).count(), name.includes("DeepSeek") ? 0 : 1);
      assert.equal(await center.getByRole("region", { name: "额外 Credits" }).count(), name === "Grok" ? 1 : 0);
      if (name === "Grok") {
        const legacy = center.getByRole("region", { name: "其他 CLI 额度窗口" });
        const monthly = legacy.getByRole("progressbar", { name: /每月额度/ });
        assert.equal(await monthly.getAttribute("value"), "93");
        assert.equal(await monthly.getAttribute("data-tone"), "red");
      }
    }

    await selectPage("额度历史");
    await center.getByRole("img", { name: /可用余额走势/ }).waitFor();
    await page.screenshot({ path: prefix + "-history.png" });
    await selectPage("提醒规则");
    const rule = center.getByLabel("深度求索DeepSeek 提醒阈值");
    await rule.fill("22");
    await rule.locator("xpath=ancestor::form").getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText("已保存。", { exact: true }).waitFor();
    assert.equal(await rule.inputValue(), "22");
    await page.screenshot({ path: prefix + "-alerts.png" });

    await selectPage("凭据管理");
    const codex = center.getByRole("article", { name: "Codex CLI 接入" });
    const grok = center.getByRole("article", { name: "Grok CLI 接入" });
    await codex.getByRole("button", { name: "打开登录终端" }).click();
    await codex.getByText(/登录终端已打开/).waitFor();
    await grok.getByText("未检测到 CLI").waitFor();
    assert.deepEqual(await page.evaluate(() => window.quotaTest.loginProviders), ["codex"]);
    await page.screenshot({ path: prefix + "-cli.png" });
    const keys = center.getByRole("group", { name: "配置 API 服务商" });
    await keys.getByRole("button", { name: "智谱GLM", exact: true }).click();
    assert.deepEqual(await center.getByLabel("密钥地域", { exact: true }).locator("option").allTextContents(), ["中国", "国际"]);
    const key = center.getByLabel("Coding Plan Key", { exact: true });
    const save = key.locator("xpath=ancestor::form").getByRole("button", { name: "加密保存" });
    await page.evaluate(() => { window.quotaTest.failCredential = true; });
    await center.getByLabel("Coding Plan 密钥地域").selectOption("global");
    await key.fill("fixture-only-key");
    await save.click();
    await page.getByText("合成凭据保存失败").waitFor();
    assert.equal(await key.inputValue(), "fixture-only-key");
    await page.evaluate(() => { window.quotaTest.failCredential = false; });
    await save.click();
    await page.getByText("已保存。", { exact: true }).waitFor();
    assert.equal(await key.inputValue(), "");
    assert.equal(await center.getByLabel("Coding Plan 密钥地域").inputValue(), "global");
    await page.screenshot({ path: prefix + "-settings.png" });
    await rail.getByRole("button", { name: "设置", exact: true }).click();
    assert.equal(await page.getByRole("heading", { name: "用量统计", exact: true }).count(), 0);
    await page.getByRole("button", { name: "管理服务商凭据" }).click();
    await center.getByRole("heading", { name: "CLI 接入", exact: true }).waitFor();
    assert.deepEqual(errors, []);
    report.push({ width, height, dark, rail: layout, overflow, pages: 9 });
    await context.close();
  }
} finally {
  await browser.close();
  db.close();
  await writeFile(output + "/report.json", JSON.stringify(report, null, 2));
}
console.log("Verified", report.length, "layout variants and", report.length * 9, "screenshots");
