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
insert.run("third-party", "custom/gateway/model:free", "none", 19, 17, 200, Date.now() - 45 * 86400000);

function quotaFixture({ failFrontendLoad }) {
  const original = window.__TAURI_INTERNALS__.invoke;
  Object.defineProperty(navigator, "clipboard", { value: { async writeText(command) { window.quotaTest.copied = command; } } });
  const now = new Date().toISOString();
  const reset = new Date(Date.now() + 90 * 60_000).toISOString();
  const providers = ["deepseek", "kimi", "glm", "qwen", "codex", "grok"].map(provider => {
    const cli = ["codex", "grok"].includes(provider);
    const active = ["deepseek", "codex", "grok", "qwen"].includes(provider);
    return { provider, displayName: provider, kind: cli ? "cli" : "api_key", health: active ? "normal" : "offline",
      credentialConfigured: active && !cli, snapshot: { provider, displayName: provider,
        status: active ? "ok" : "not_configured", source: cli ? "cli" : "official_api",
        plan: provider === "codex" ? { tier: "plus" } : provider === "grok" ? { tier: "supergrok" } : provider === "qwen" ? { tier: "free" } : undefined,
        lastUpdated: active ? now : undefined,
        subscriptionResets: provider === "codex" ? { availableCount: 2, expirations: [reset] } : undefined,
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
  const rule = (id, provider, metric, threshold, enabled = true) => ({ id, provider, metric, threshold, enabled, operator: "lt", cooldownMinutes: 30 });
  const rules = ["deepseek", "kimi", "glm", "qwen"].flatMap(provider => ["CNY", "USD"].map(currency =>
    rule(`${provider}-${currency}`, provider, `balance.available.${currency}`, 20, provider !== "glm")));
  rules.push(
    rule("glm-weekly", "glm", "quota.weekly.remaining_percent", 10),
    rule("codex-weekly", "codex", "quota.weekly.remaining_percent", 15),
    rule("grok-credits", "grok", "quota.subscription.remaining_percent", 15),
  );
  const fixture = { providers, monitors: {}, nextRefresh: {}, networkBackoff: [], rules, events: [
    { id: 1, provider: "deepseek", message: "DeepSeek 当前 3.21 USD，阈值 20 USD", createdAt: now },
    { id: 2, provider: "codex", message: "Codex 当前 10.00 %，阈值 20.00 %", createdAt: now },
  ] };
  window.quotaTest = { calls: [], error: false, failCredential: false, empty: false, delayUsage: false, loginProviders: [], fixture };
  window.backgroundResets = [];
  window.__TAURI_INTERNALS__.invoke = async (command, args = {}) => {
    if (command === "plugin:opener|open_url") {
      window.quotaTest.openedUrl = args.url;
      return;
    }
    if (failFrontendLoad && command === "plugin:sql|select" && args.query === "SELECT 1 AS ready") throw new Error("合成前端初始化探测失败");
    if (command === "agent_audio_key") {
      if (args.key !== null) localStorage.setItem("_fixture_audio_configured", args.key ? "1" : "0");
      return localStorage.getItem("_fixture_audio_configured") === "1";
    }
    if (command === "plugin:sql|select" && args.query.includes("FROM llm_usage") && !args.query.includes("AS week_in") && !args.query.includes("GROUP BY day")) {
      if (window.quotaTest.failUsage) throw new Error("合成本地用量读取失败");
      if (window.quotaTest.delayUsage) await new Promise(resolve => setTimeout(resolve, 500));
      return window.quotaTest.empty ? [] : window.queryUsage(args.query, args.values);
    }
    if (command === "backgrounds_read") {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="#173843"/><stop offset="1" stop-color="#4e96a7"/></linearGradient></defs><path fill="url(#sky)" d="M0 0h1440v900H0z"/><path fill="#a4bfaf" d="m0 605 260-95 330 195 320-155 530 125v225H0z"/></svg>';
      return { app: { entry: { path: "synthetic.svg", kind: "image", width: 1440, height: 900, bytes: svg.length, modified: 0 }, url: "data:image/svg+xml," + encodeURIComponent(svg), error: null }, player: null };
    }
    if (command === "backgrounds_reset") {
      window.backgroundResets.push(args.target);
      return;
    }
    if (!command.startsWith("quota_")) return original(command, args);
    window.quotaTest.calls.push(command);
    const item = providers.find(p => p.provider === args.provider);
    switch (command) {
      case "quota_cli_status": return { installed: args.provider === "codex", authFile: args.provider === "codex", canLaunch: true };
      case "quota_cli_login": window.quotaTest.loginProviders.push(args.provider); return args.provider === "codex";
      case "quota_overview":
        if (window.quotaTest.error) throw { message: "合成读取失败" };
        return structuredClone(fixture);
      case "quota_refresh_visible_subscription":
        if (args.provider === "codex" && window.quotaTest.nextSubscriptionPercent !== undefined) {
          item.snapshot.quotaWindows.find(window => window.id === "weekly").usedPercent = window.quotaTest.nextSubscriptionPercent;
          item.snapshot.lastUpdated = new Date().toISOString();
          window.__emit("quota-updated", args.provider);
        }
        return;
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
    await context.addInitScript(({ source, dark, failFrontendLoad }) => {
      // Keep both fixture installers in a single init script to enforce order.
      (0, eval)(source[0])({ dark });
      localStorage.setItem("wb_agent_open", "0");
      localStorage.setItem("wb_chat_channel", "api");
      (0, eval)(source[1])({ failFrontendLoad });
    }, { source: ["(" + installAgentFixture + ")", "(" + quotaFixture + ")"], dark, failFrontendLoad: width === 2048 });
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
    const contentBounds = locator => locator.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      const left = parseFloat(css.paddingLeft);
      return { x: rect.x + left, y: rect.y, width: rect.width - left - parseFloat(css.paddingRight) };
    });
    const titleBounds = await contentBounds(tabs);
    const headBounds = await center.locator(".uc-page-head").boundingBox();
    const shellBounds = await center.boundingBox();
    assert(headBounds.x - shellBounds.x < 48 && shellBounds.width - headBounds.width < 96, "Content should use the available width");
    assert(Math.abs(titleBounds.x - headBounds.x) < 1 && Math.abs(titleBounds.width - headBounds.width) < 1);
    const heading = center.locator(".uc-heading");
    const selectPage = async name => {
      await tabs.getByRole("button", { name, exact: true }).click();
      const next = await contentBounds(tabs);
      assert(Math.abs(next.x - titleBounds.x) < 1 && Math.abs(next.y - titleBounds.y) < 1);
      const head = await center.locator(".uc-page-head").boundingBox();
      assert(Math.abs(head.x - headBounds.x) < 1 && Math.abs(head.y - headBounds.y) < 1);
      assert(Math.abs(head.width - headBounds.width) < 1);
      const headingBox = await contentBounds(heading);
      assert(Math.abs(headingBox.x - head.x) < 1 && Math.abs(headingBox.width - head.width) < 1);
      assert.equal(await page.evaluate(() => window.scrollY), 0, "Each tab starts at the page top");
    };
    const metrics = center.locator(".uc-metrics");
    await metrics.getByText("34,101", { exact: true }).waitFor();
    assert(await center.getByLabel("模型", { exact: true }).locator('option[value="deepseek-flash"]').textContent().then(label => label.includes("DeepSeek-V4.1-Flash")));
    assert.deepEqual(await page.evaluate(() => window.quotaTest.calls), [], "Local tab must not query quota IPC");
    const prefix = output + "/" + (dark ? "dark" : "light") + "-" + width;
    const assertBubble = async bubble => {
      await bubble.waitFor();
      assert(await bubble.evaluate(el => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight &&
          el.contains(document.elementFromPoint((left + right) / 2, top + 10));
      }), "Confirmation bubble must be fully visible above surrounding content");
      assert(await bubble.getByRole("button", { name: "取消", exact: true }).evaluate(el => document.activeElement === el));
    };
    await page.screenshot({ path: prefix + "-local.png" });
    const overflow = await center.evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth }));
    assert(overflow.scroll <= overflow.width + 1, JSON.stringify(overflow));
    const preview = center.locator('[aria-label="最近调用表"] tbody tr');
    assert.equal(await preview.count(), 6);
    assert(await preview.locator('td[title="deepseek-flash"]').first().textContent().then(label => label.includes("DeepSeek-V4.1-Flash")));
    const openDetails = center.getByRole("button", { name: "查看全部调用", exact: true });
    await openDetails.click();
    const details = page.getByRole("dialog", { name: "全部调用明细", exact: true });
    const allRows = details.locator("tbody tr");
    await details.getByText("第 1–25 条 · 共 27 条").waitFor();
    assert(await allRows.locator('td[title="deepseek-flash"]').first().textContent().then(label => label.includes("DeepSeek-V4.1-Flash")));
    assert.equal(await allRows.count(), 25);
    const box = await details.boundingBox();
    assert(Math.abs(box.x + box.width / 2 - width / 2) < 1 && Math.abs(box.y + box.height / 2 - height / 2) < 1);
    assert.equal(await details.evaluate(el => el.matches(":modal")), true);
    await page.keyboard.press("Control+Shift+M");
    assert(await details.isVisible(), "Background page shortcuts should pause inside the dialog");
    const pageBeforeClose = await page.evaluate(() => window.scrollY);
    await page.screenshot({ path: prefix + "-details.png" });
    await details.getByRole("button", { name: "下一页", exact: true }).click();
    await details.getByText("第 26–27 条 · 共 27 条").waitFor();
    assert.equal(await allRows.count(), 2);
    await page.keyboard.press("Escape");
    await details.waitFor({ state: "hidden" });
    assert(await openDetails.evaluate(el => el === document.activeElement));
    assert.equal(await page.evaluate(() => window.scrollY), pageBeforeClose);
    assert.equal(await center.getByLabel("服务商", { exact: true }).locator('option[value="codex"]').textContent(), "ChatGPT");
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
    await center.getByRole("button", { name: "近 90 天", exact: true }).click();
    await center.getByLabel("服务商", { exact: true }).selectOption("custom");
    await metrics.getByText("36", { exact: true }).waitFor();
    await preview.filter({ hasText: "gateway/model:free" }).waitFor();
    await page.evaluate(() => { window.quotaTest.failUsage = true; });
    await center.getByRole("button", { name: "刷新用量" }).click();
    await center.getByRole("alert").getByText("合成本地用量读取失败", { exact: false }).waitFor();
    assert(await metrics.getByText("36", { exact: true }).isVisible());
    await page.evaluate(() => { window.quotaTest.failUsage = false; });
    await center.getByRole("button", { name: "自定义", exact: true }).click();
    await center.getByLabel("起始日期").fill("2000-01-01");
    await center.getByRole("alert").getByText("请选择有效日期，最多 366 天").waitFor();
    await center.getByRole("button", { name: "近 7 天", exact: true }).click();
    await page.evaluate(() => { window.quotaTest.empty = true; });
    await center.getByRole("button", { name: "刷新用量" }).click();
    await center.getByText("此范围内还没有 Token 记录。").waitFor();
    await page.screenshot({ path: prefix + "-empty.png" });

    await page.evaluate(() => { window.quotaTest.error = true; });
    await selectPage("服务商额度");
    await center.getByText("合成读取失败", { exact: false }).waitFor();
    await page.evaluate(() => { window.quotaTest.error = false; });
    await center.getByRole("button", { name: "重试读取" }).click();
    await center.getByText("56.78 CNY", { exact: true }).waitFor();
    const cards = center.getByRole("group", { name: "选择服务商" });
    const geminiCard = cards.getByRole("button", { name: /^Gemini/ });
    const gatewayCard = cards.getByRole("button", { name: /^第三方 API/ });
    await geminiCard.getByText("待配置", { exact: true }).waitFor();
    assert.equal(await cards.getByRole("button").count(), 8);
    if (width >= 1440) assert.equal(await cards.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length), 4);
    insert.run("card-gemini", "gemini/models/gemini-card", "none", 115, 42, 200, Date.now() - 3600000);
    insert.run("card-custom", "custom/gateway/card", "none", 17, 9, 200, Date.now() - 3600000);
    await page.evaluate(() => {
      window.quotaTest.empty = false;
      localStorage.setItem("_fixture_provider_keys", JSON.stringify({ custom: true }));
      localStorage.setItem("_fixture_provider_config", JSON.stringify({ custom: { baseUrl: "https://gateway.example.test/v1", region: "cn", workspace: "" } }));
      window.__emit("llm-usage-updated", null);
    });
    await geminiCard.getByText("157 Token").waitFor();
    await gatewayCard.getByText("26 Token").waitFor();
    await gatewayCard.getByText("已配置", { exact: true }).waitFor();
    await geminiCard.click();
    const geminiUsage = center.getByRole("region", { name: "Gemini API 用量", exact: true });
    await geminiUsage.getByText("115", { exact: true }).waitFor();
    await geminiUsage.getByRole("button", { name: "AI Studio 用量" }).click();
    assert.equal(await page.evaluate(() => window.quotaTest.openedUrl), "https://aistudio.google.com/usage");
    await geminiUsage.getByRole("button", { name: "AI Studio 账单" }).click();
    assert.equal(await page.evaluate(() => window.quotaTest.openedUrl), "https://aistudio.google.com/billing");
    await geminiUsage.scrollIntoViewIfNeeded();
    await page.screenshot({ path: prefix + "-gemini-card.png" });
    await geminiUsage.getByRole("button", { name: "查看本地用量" }).click();
    assert.equal(await center.getByLabel("服务商", { exact: true }).inputValue(), "gemini");
    await metrics.getByText("157", { exact: true }).waitFor();
    await selectPage("服务商额度");
    await gatewayCard.click();
    const gatewayUsage = center.getByRole("region", { name: "第三方 API 用量", exact: true });
    await gatewayUsage.getByText(/gateway\.example\.test/).waitFor();
    await page.evaluate(() => { window.quotaTest.failUsage = true; });
    await gatewayUsage.getByRole("button", { name: "刷新本地数据" }).click();
    await gatewayUsage.getByText(/当前显示上次读取的数据/).waitFor();
    assert(await gatewayUsage.getByText("17", { exact: true }).isVisible());
    await page.evaluate(() => { window.quotaTest.failUsage = false; });
    await gatewayUsage.getByRole("button", { name: "刷新本地数据" }).click();
    await gatewayUsage.getByText(/当前显示上次读取的数据/).waitFor({ state: "hidden" });
    await gatewayUsage.scrollIntoViewIfNeeded();
    await page.screenshot({ path: prefix + "-gateway-card.png" });
    await gatewayUsage.getByRole("button", { name: "管理第三方凭据与模型" }).click();
    assert.equal(await center.getByRole("group", { name: "配置 API 服务商" }).getByRole("button", { name: "第三方 API", exact: true }).getAttribute("aria-pressed"), "true");
    await page.evaluate(() => {
      localStorage.removeItem("_fixture_provider_keys");
      localStorage.removeItem("_fixture_provider_config");
    });
    db.prepare("DELETE FROM llm_usage WHERE id IN ('card-gemini', 'card-custom')").run();
    await selectPage("服务商额度");
    await cards.getByRole("button", { name: /^深度求索DeepSeek/ }).click();
    const membership = center.locator(".uc-provider-card .uc-provider-title .uc-member-badge");
    const badgeBackground = dark ? "rgb(62, 48, 25)" : "rgb(255, 243, 207)";
    assert.deepEqual(await membership.evaluateAll(chips => chips.map(chip => {
      const { backgroundColor, borderRadius } = getComputedStyle(chip);
      return [chip.previousElementSibling.textContent, chip.textContent, backgroundColor, borderRadius, chip.childElementCount];
    })), [
      ["ChatGPT", "Plus", badgeBackground, "999px", 0], ["Grok", "SuperGrok", badgeBackground, "999px", 0],
    ]);
    await page.screenshot({ path: prefix + "-providers.png" });
    await center.getByRole("checkbox", { name: "自动监测" }).check();
    await center.getByText("等待后台检查").waitFor();
    await center.getByRole("button", { name: "刷新此服务商" }).click();
    await center.getByText("合成网络失败").waitFor();
    assert(await center.getByText("56.78 CNY", { exact: true }).isVisible());
    const refreshCount = await page.evaluate(() => {
      const { calls, fixture } = window.quotaTest;
      const item = fixture.providers.find(provider => provider.provider === "deepseek");
      item.snapshot.error = { code: "TIMEOUT", message: "合成自动监测请求超时", retryable: true };
      fixture.nextRefresh.deepseek = new Date(Date.now() + 15 * 60_000).toISOString();
      fixture.networkBackoff = ["deepseek"];
      fixture.events.unshift({ id: 4, provider: "deepseek", metric: "monitor.network", message: "DeepSeek 额度自动监测暂时无法连接。请检查网络，或确认所需的 VPN 已连接。自动重试已放缓。", createdAt: new Date().toISOString() });
      window.__emit("quota-updated", "deepseek");
      return calls.filter(call => call === "quota_refresh").length;
    });
    await center.getByText("合成自动监测请求超时").waitFor();
    await center.getByText(/网络连接异常，已延长重试间隔 · 下次检查/).waitFor();
    assert(await center.getByText("56.78 CNY", { exact: true }).isVisible());
    assert.equal(await page.evaluate(() => window.quotaTest.calls.filter(call => call === "quota_refresh").length), refreshCount);
    await center.getByRole("button", { name: /ChatGPT/ }).click();
    const subscription = center.getByRole("region", { name: "订阅额度", exact: true });
    for (const [period, tone, used] of [["5 小时", "green", 30], ["每周", "yellow", 75]]) {
      const bar = subscription.getByRole("progressbar", { name: `${period} 已用额度` });
      await bar.waitFor();
      assert.equal(await bar.getAttribute("data-tone"), tone);
      assert.equal(await bar.getAttribute("value"), String(used));
    }
    assert.equal(await subscription.getByText("重置时间", { exact: true }).count(), 2);
    const resets = center.getByRole("region", { name: "订阅重置卡" });
    await resets.getByText("可用 2 次").waitFor();
    assert.equal(await resets.locator("time").count(), 1);
    assert.equal(await subscription.getByRole("progressbar", { name: /每月/ }).count(), 0);
    const tones = await subscription.locator("progress").evaluateAll(bars =>
      bars.map(bar => getComputedStyle(bar).getPropertyValue("--uc-progress-color").trim()));
    assert.equal(new Set(tones).size, 2);
    const weekly = subscription.getByRole("progressbar", { name: "每周 已用额度" });
    const subscriptionRefreshes = () => page.evaluate(() => window.quotaTest.calls.filter(call => call === "quota_refresh_visible_subscription").length);
    await center.getByText("仅手动刷新").waitFor();
    const initialRefreshes = await subscriptionRefreshes();
    assert.equal(initialRefreshes, 0, "Opening subscription detail must respect the disabled switch");
    await page.evaluate(() => {
      window.quotaTest.nextSubscriptionPercent = 91;
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(230);
    assert.equal(await subscriptionRefreshes(), initialRefreshes);
    assert.equal(await weekly.getAttribute("value"), "75");
    const subscriptionMonitor = center.getByRole("checkbox", { name: "自动监测" });
    await subscriptionMonitor.check();
    await page.waitForFunction(() => window.quotaTest.fixture.monitors.codex === true);
    await page.getByText("已保存。", { exact: true }).waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await subscription.locator('progress[aria-label="每周 已用额度"][data-tone="red"]').waitFor();
    assert.equal(await weekly.getAttribute("value"), "91");
    assert(!tones.includes(await weekly.evaluate(el => getComputedStyle(el).getPropertyValue("--uc-progress-color").trim())));
    await page.evaluate(() => {
      window.quotaTest.nextSubscriptionPercent = 75;
      window.dispatchEvent(new Event("focus"));
    });
    await subscription.locator('progress[aria-label="每周 已用额度"][data-tone="yellow"]').waitFor();
    await subscriptionMonitor.uncheck();
    await center.getByText("仅手动刷新").waitFor();
    const disabledRefreshes = await subscriptionRefreshes();
    await page.evaluate(() => {
      window.quotaTest.nextSubscriptionPercent = 99;
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(230);
    assert.equal(await subscriptionRefreshes(), disabledRefreshes);
    assert.equal(await weekly.getAttribute("value"), "75");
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
    await center.getByText("ChatGPT 当前 10.00 %，阈值 20.00 %", { exact: true }).waitFor();
    await center.getByText(/DeepSeek 额度自动监测暂时无法连接.*VPN/).waitFor();
    const thresholds = center.getByRole("region", { name: "阈值设置", exact: true });
    const deepseek = thresholds.getByRole("region", { name: "深度求索DeepSeek", exact: true });
    const glm = thresholds.getByRole("region", { name: "智谱GLM", exact: true });
    const apiRule = "API · 可用余额";
    const subscriptionRule = "订阅 · 可用额度";
    async function saveThreshold(card, metric, id, threshold, enabled) {
      const name = await card.getByRole("heading").innerText();
      const field = card.getByLabel(`${name} ${metric} 提醒阈值`);
      await field.fill(String(threshold));
      await card.getByLabel(`${name} ${metric} 启用提醒`).setChecked(enabled);
      const save = field.locator("xpath=ancestor::form").getByRole("button", { name: "保存", exact: true });
      await save.click();
      await page.waitForFunction(({id, threshold, enabled}) => window.quotaTest.fixture.rules.some(rule =>
        rule.id === id && rule.threshold === threshold && rule.enabled === enabled), {id, threshold, enabled});
      await page.waitForFunction(name => [...document.querySelectorAll(".uc-rule input[type=number]")]
        .find(input => input.getAttribute("aria-label") === name)?.form.querySelector("button").disabled, `${name} ${metric} 提醒阈值`);
    }
    assert.equal(await deepseek.getByRole("button", { name: subscriptionRule }).count(), 0);
    await saveThreshold(deepseek, "中国区可用余额（CNY）", "deepseek-CNY", 22, true);
    assert.equal(await deepseek.getByLabel(/国际区可用余额.*提醒阈值/).inputValue(), "20");
    await saveThreshold(glm, "国际区可用余额（USD）", "glm-USD", 3.5, true);
    await glm.getByRole("button", { name: subscriptionRule }).click();
    assert.equal(await glm.getByRole("button", { name: subscriptionRule }).getAttribute("aria-pressed"), "true");
    assert.equal(await glm.getByLabel(/每周可用额度.*提醒阈值/).getAttribute("max"), "100");
    await saveThreshold(glm, "每周可用额度 (%)", "glm-weekly", 8, false);
    await glm.getByRole("button", { name: apiRule }).click();
    assert.equal(await glm.getByLabel(/国际区可用余额.*提醒阈值/).inputValue(), "3.5");
    assert(await glm.getByLabel(/国际区可用余额.*启用提醒/).isChecked());
    assert.equal(await glm.getByLabel(/中国区可用余额.*提醒阈值/).inputValue(), "20");
    for (const name of ["ChatGPT", "Grok"]) {
      const card = thresholds.getByRole("region", { name, exact: true });
      await card.getByRole("button", { name: apiRule }).click();
      await card.getByText(/暂无法自动读取可用余额/).waitFor();
      await card.getByRole("button", { name: subscriptionRule }).click();
      await card.getByRole("spinbutton").waitFor();
    }
    for (const name of ["Gemini", "第三方 API"]) {
      const card = thresholds.getByRole("region", { name, exact: true });
      await card.getByRole("button", { name: apiRule }).waitFor();
      await card.getByText(/暂无法自动读取/).waitFor();
      assert.equal(await card.getByRole("spinbutton").count(), 0);
    }
    assert.equal(await center.getByRole("region", { name: "本机 Token 用量提醒" }).count(), 0);
    await page.screenshot({ path: prefix + "-alerts.png" });

    await selectPage("凭据管理");
    const access = center.getByRole("combobox", { name: "ChatGPT", exact: true });
    assert.equal(await access.inputValue(), "subscription");
    await access.selectOption("api");
    assert.equal(await access.inputValue(), "api");
    assert.equal(await page.evaluate(() => localStorage.getItem("wb_agent_access_v1")), null);
    const apply = center.getByRole("button", { name: "应用", exact: true });
    const accessConfirm = page.getByRole("dialog", { name: "确认切换 Chat / Work 调用方式？", exact: true });
    await apply.click();
    await assertBubble(accessConfirm);
    await accessConfirm.getByText("ChatGPT切换为 API Key", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("wb_agent_access_v1")), null);
    await page.screenshot({ path: prefix + "-access-confirm.png" });
    await accessConfirm.getByRole("button", { name: "取消", exact: true }).click();
    await accessConfirm.waitFor({ state: "hidden" });
    assert.equal(await access.inputValue(), "api");
    assert.equal(await page.evaluate(() => localStorage.getItem("wb_agent_access_v1")), null);
    await apply.click();
    await accessConfirm.getByRole("button", { name: "确认应用", exact: true }).click();
    await page.getByText("调用方式已应用。").waitFor();
    const sharedApis = center.getByRole("group", { name: "配置 API 服务商" });
    for (const name of ["ChatGPT", "Grok", "Gemini"]) {
      await sharedApis.getByRole("button", { name, exact: true }).waitFor();
    }
    const codex = center.getByRole("article", { name: "ChatGPT CLI 接入" });
    const cursor = center.getByRole("article", { name: "Cursor CLI 接入" });
    const grok = center.getByRole("article", { name: "Grok CLI 接入" });
    for (const [card, command] of [[codex, "codex login"], [cursor, "agent login"], [grok, "grok login"]]) {
      const copy = card.getByRole("button", { name: "复制命令" });
      assert(await copy.evaluate(button => {
        const box = button.parentElement.getBoundingClientRect();
        const rect = button.getBoundingClientRect();
        return [rect.top - box.top, box.right - rect.right, box.bottom - rect.bottom].every(gap => Math.abs(gap - 1) < 0.6);
      }), "Copy button must meet all three inner edges");
      await copy.click();
      await card.getByText("登录命令已复制。").waitFor();
      assert.equal(await page.evaluate(() => window.quotaTest.copied), command);
    }
    await codex.getByRole("button", { name: "打开登录终端" }).click();
    await codex.getByText(/登录终端已打开/).waitFor();
    await grok.getByText("未检测到 CLI").waitFor();
    await grok.getByRole("button", { name: "打开登录终端" }).click();
    await grok.getByText(/终端已打开。请先按安装指南/).waitFor();
    await cursor.getByRole("button", { name: "打开登录终端" }).click();
    await cursor.getByText(/终端已打开。请先按安装指南/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.quotaTest.loginProviders), ["codex", "grok", "grok-cursor"]);
    await page.screenshot({ path: prefix + "-cli.png" });
    const keys = center.getByRole("group", { name: "配置 API 服务商" });
    await page.evaluate(() => {
      localStorage.setItem("_fixture_provider_keys", JSON.stringify({ qwen: true }));
      localStorage.setItem("_fixture_provider_config", JSON.stringify({ qwen: { region: "qianwen", workspace: "" } }));
    });
    await keys.getByRole("button", { name: "千问Qwen", exact: true }).click();
    await center.getByLabel("密钥地域", { exact: true }).selectOption("cn");
    await center.getByRole("button", { name: "保存接入地域", exact: true }).click();
    await center.getByText("已保存接入地域，继续使用原密钥").waitFor();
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
    await keys.getByRole("button", { name: "第三方 API", exact: true }).click();
    await center.getByLabel("第三方 API Base URL").fill("https://gateway.example/v1");
    await center.getByLabel("第三方 API Key", { exact: true }).fill("synthetic-gateway-key");
    const catalog = center.getByRole("region", { name: "已保存模型" });
    await catalog.getByRole("button", { name: "添加模型", exact: true }).click();
    await catalog.getByLabel("模型 ID", { exact: true }).fill("gateway/model:free");
    await catalog.getByLabel("显示名称（可选）", { exact: true }).fill("网关模型");
    await catalog.getByRole("button", { name: "保存模型", exact: true }).click();
    await catalog.getByText("网关模型", { exact: true }).waitFor();
    assert.equal(await center.getByLabel("测试模型 ID", { exact: true }).inputValue(), "gateway/model:free");
    await center.getByRole("button", { name: "测试调用（计费）", exact: true }).click();
    await center.getByText(/合成连接测试完成/).waitFor();
    await center.getByRole("button", { name: "保存密钥", exact: true }).click();
    await center.getByText("已加密保存到本机").waitFor();
    assert.equal(await center.getByLabel("第三方 API Key", { exact: true }).inputValue(), "");
    assert.equal(await catalog.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
    await catalog.scrollIntoViewIfNeeded();
    await page.screenshot({ path: prefix + "-third-party.png" });
    await rail.getByRole("button", { name: "设置", exact: true }).click();
    assert.equal(await page.getByRole("heading", { name: "用量统计", exact: true }).count(), 0);
    assert.equal(await page.getByRole("heading", { name: "AI 服务商", exact: true }).count(), 0);
    await rail.getByRole("button", { name: "用量中心", exact: true }).click();
    await center.getByRole("button", { name: "凭据管理", exact: true }).click();
    await center.getByRole("heading", { name: "CLI 接入", exact: true }).waitFor();
    const audio = center.getByRole("region", { name: "ElevenLabs 音频服务" });
    await audio.getByLabel("ElevenLabs API Key").fill("fixture-audio-key");
    await audio.getByRole("button", { name: "保存音频密钥" }).click();
    await audio.getByText("已配置", { exact: true }).waitFor();
    await selectPage("提醒规则");
    await selectPage("凭据管理");
    await audio.getByRole("button", { name: "删除音频密钥" }).click();
    await audio.getByLabel("ElevenLabs API Key").waitFor();
    assert.equal(await access.inputValue(), "api");
    await center.getByRole("combobox", { name: "Grok", exact: true }).selectOption("api");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("wb_agent_access_v1")).grok), "subscription");
    await apply.click();
    await accessConfirm.getByText("Grok切换为 API Key", { exact: true }).waitFor();
    await accessConfirm.getByRole("button", { name: "确认应用", exact: true }).click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("wb_agent_access_v1")).grok), "api");
    for (const name of ["ChatGPT", "Grok", "Gemini"]) {
      await sharedApis.getByRole("button", { name, exact: true }).click();
      const secret = center.getByLabel(name + " API Key", { exact: true });
      await secret.fill("fixture-key");
      await center.getByRole("button", { name: "测试调用（计费）", exact: true }).click();
      await center.getByText(/合成连接测试完成/).waitFor();
      assert.equal(await secret.inputValue(), "fixture-key");
      await center.getByRole("button", { name: "保存密钥", exact: true }).click();
      await center.getByText("已加密保存到本机").waitFor();
      await center.getByRole("button", { name: "测试调用（计费）", exact: true }).click();
      await center.getByText(/合成连接测试完成/).waitFor();
    }
    await rail.getByRole("button", { name: "Agent", exact: true }).click();
    await page.addStyleTag({ content: ".pet-wrap{display:none!important}" });
    const pickerButton = page.getByRole("button", { name: "模型与思考强度", exact: true });
    await pickerButton.click();
    await page.getByRole("button", { name: "选择模型", exact: true }).click();
    const providerPicker = page.getByLabel("API 服务商", { exact: true });
    for (const [name, provider, model] of [["ChatGPT", "openai", "GPT-5.4 Mini"], ["Grok", "xai", "Grok 4.7"], ["Gemini", "gemini", "Gemini 3.8 Flash"]]) {
      const option = providerPicker.getByRole("option", { name, exact: true });
      assert.equal(await option.count(), 1);
      assert.equal(await option.getAttribute("value"), provider);
      await providerPicker.selectOption(provider);
      await page.getByRole("button", { name: model, exact: true }).waitFor();
    }
    await rail.getByRole("button", { name: "设置", exact: true }).click();
    const backgroundRow = page.locator(".setting-row").filter({ hasText: "主界面背景" });
    const resetBackground = backgroundRow.getByRole("button", { name: "恢复默认", exact: true });
    const backgroundConfirm = page.getByRole("dialog", { name: "恢复默认主界面背景？", exact: true });
    await resetBackground.click();
    await assertBubble(backgroundConfirm);
    await page.screenshot({ path: prefix + "-background-confirm.png" });
    await page.keyboard.press("Escape");
    await backgroundConfirm.waitFor({ state: "hidden" });
    assert(await resetBackground.evaluate(el => document.activeElement === el));
    assert.deepEqual(await page.evaluate(() => window.backgroundResets), []);
    await resetBackground.click();
    await backgroundConfirm.waitFor();
    await page.getByRole("heading", { name: "个性化", exact: true }).click();
    await backgroundConfirm.waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() => window.backgroundResets), []);
    await resetBackground.click();
    await backgroundConfirm.getByRole("button", { name: "确认恢复", exact: true }).click();
    await backgroundRow.getByText("使用默认背景", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.backgroundResets), ["app"]);
    assert.deepEqual(errors, []);
    report.push({ width, height, dark, rail: layout, overflow, pages: 14 });
    await context.close();
  }
} finally {
  await browser.close();
  db.close();
  await writeFile(output + "/report.json", JSON.stringify(report, null, 2));
}
console.log("Verified", report.length, "layout variants and", report.reduce((total, variant) => total + variant.pages, 0), "screenshots");
