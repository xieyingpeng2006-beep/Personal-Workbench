// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { getUsageCenterReport, getUsageDashboard, initDb } from "../src/lib/db";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));
let sqlite: InstanceType<typeof DatabaseSync>;
beforeEach(async () => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE llm_usage (token_in INTEGER, token_out INTEGER, created_at INTEGER)");
  vi.mocked(Database.get).mockReturnValue({ select: async (sql: string, values: number[] = []) => sqlite.prepare(sql).all(Object.fromEntries(values.map((v, i) => [String(i + 1), v]))) } as unknown as Database);
  await initDb();
});
afterEach(() => sqlite.close());
it("aggregates real SQLite rows at local 7/30-day boundaries and retains older lifetime usage", async () => {
  const add = (year: number, month: number, day: number, tokens: number, time = 0) => sqlite.prepare("INSERT INTO llm_usage VALUES (?, ?, ?)").run(tokens, tokens * 2, new Date(year, month - 1, day).getTime() + time);
  add(2026, 9, 26, 1, 86399999); // Just before the 30-day boundary.
  add(2026, 9, 27, 10);
  add(2026, 10, 19, 100, 86399999); // Just before the 7-day boundary.
  add(2026, 10, 20, 1000);
  add(2026, 10, 26, 10000, 86399999);
  add(2026, 10, 27, 100000); // Future local day must not pollute totals.
  const result = await getUsageDashboard(new Date(2026, 9, 26, 12));
  expect(result.week).toEqual({ calls: 2, token_in: 11000, token_out: 22000 });
  expect(result.month).toEqual({ calls: 4, token_in: 11110, token_out: 22220 });
  expect(result.total).toEqual({ calls: 5, token_in: 11111, token_out: 22222 });
  expect(result.days).toHaveLength(30);
  expect(result.days.reduce((sum, d) => sum + d.token_in, 0)).toBe(result.month.token_in);
  expect(result.days[0]).toMatchObject({ day: "2026-09-27", token_in: 10 });
});
it("returns zero-filled rectangular chart dates for an empty ledger", async () => {
  const result = await getUsageDashboard(new Date(2026, 9, 26));
  expect(result.total).toEqual({ calls: 0, token_in: 0, token_out: 0 });
  expect(result.days).toHaveLength(30);
  expect(result.days.every(day => day.token_in === 0 && day.token_out === 0)).toBe(true);
});
it("groups old Cursor usage and native Grok usage under the same model filter", async () => {
  sqlite.exec(`DROP TABLE llm_usage;
    CREATE TABLE llm_usage (id TEXT, model TEXT, profile TEXT, token_in INTEGER, token_out INTEGER, latency_ms INTEGER, created_at INTEGER)`);
  const insert = sqlite.prepare("INSERT INTO llm_usage VALUES (?, ?, 'none', 5, 2, 10, ?)");
  const timestamp = new Date(2026, 10, 10, 12).getTime();
  insert.run("a", "grok-cursor/grok-4.7", timestamp);
  insert.run("b", "grok/grok-4.7", timestamp);
  const report = await getUsageCenterReport({ from: "2026-11-10", to: "2026-11-10", provider: "grok", model: "grok/grok-4.7" });
  expect(report.catalog).toEqual(["grok/grok-4.7"]);
  expect(report.models).toEqual([{ provider: "grok", model: "grok/grok-4.7", calls: 2, token_in: 10, token_out: 4 }]);
  expect(report.entries).toHaveLength(2);
});
