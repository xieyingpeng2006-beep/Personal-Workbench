import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { bulkWrite, clearAllDb, initDb } from "../src/lib/db";
import type { AppState } from "../src/lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { load: vi.fn() } }));

const execute = vi.fn();
const state: AppState = {
  schedule: [], todo: [], txn: [], accounts: [],
  settings: { budget: 0, reduceTransparency: false, taskFile: "" },
};

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(Database.load).mockResolvedValue({ execute } as unknown as Database);
  await initDb();
});

it("submits replacements and settings in one transaction, with bound values", async () => {
  await bulkWrite(state);
  expect(execute).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledOnce();
  const [command, args] = vi.mocked(invoke).mock.calls[0];
  expect(command).toBe("execute_transaction");
  const statements = (args as { statements: { query: string; values: unknown[] }[] }).statements;
  expect(statements.slice(0, 4).map((s) => s.query)).toEqual([
    "DELETE FROM schedule_event", "DELETE FROM todo_item", "DELETE FROM txn", "DELETE FROM account",
  ]);
  expect(statements.find((s) => s.values[0] === "budget")?.values).toEqual(["budget", "0"]);
});

it("propagates transaction failures", async () => {
  vi.mocked(invoke).mockRejectedValueOnce(new Error("constraint failed"));
  await expect(bulkWrite(state)).rejects.toThrow("constraint failed");
});

it("clears all business tables atomically and records intentional emptiness", async () => {
  await clearAllDb();
  expect(invoke).toHaveBeenCalledOnce();
  expect(execute).not.toHaveBeenCalled();
  const args = vi.mocked(invoke).mock.calls[0][1] as { statements: { query: string }[] };
  expect(args.statements).toHaveLength(5);
  expect(args.statements[4].query).toContain("initialized");
});
