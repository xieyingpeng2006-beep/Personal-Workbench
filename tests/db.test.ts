import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { bulkWrite, clearAllDb, initDb, commitStateChange, deleteTodo } from "../src/lib/db";
import type { AppState } from "../src/lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));

const execute = vi.fn();
const state: AppState = {
  schedule: [], todo: [], txn: [], accounts: [],
  settings: { budget: 0, reduceTransparency: false, taskFile: "" },
};

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(Database.get).mockReturnValue({ execute, select: vi.fn().mockResolvedValue([{ ready: 1 }]) } as unknown as Database);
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
  expect(args.statements).toHaveLength(10);
  expect(args.statements[4].query).toContain("UPDATE task_center");
  expect(args.statements[5].query).toContain("DELETE FROM finance_import_batch");
  expect(args.statements[6].query).toContain("DELETE FROM brief_report");
  expect(args.statements[7].query).toContain("pending_journal_delete:");
  expect(args.statements[8].query).toContain("DELETE FROM journal_entry");
  expect(args.statements[9].query).toContain("initialized");
});

it("business mutation and Agent audit share one transaction; undo shares its status write", async () => {
  const next = { ...state, settings: { ...state.settings, budget: 500 } };
  const action = { id: "action", tool: "set_budget", level: "L2", args_json: "{}", preview: "budget", undo_payload: "{}", status: "executed", created_at: 1, executed_at: 1, undone_at: null };
  await commitStateChange(state, next, action);
  expect(execute).not.toHaveBeenCalled(); expect(invoke).toHaveBeenCalledOnce();
  const statements = (vi.mocked(invoke).mock.calls[0][1] as { statements: { query: string; values: unknown[] }[] }).statements;
  expect(statements.some(s => s.values.includes("500"))).toBe(true);
  expect(statements.some(s => s.query.includes("INSERT INTO agent_action"))).toBe(true);
  vi.mocked(invoke).mockClear();
  await commitStateChange(next, state, undefined, "action");
  expect(invoke).toHaveBeenCalledOnce();
  expect(JSON.stringify(vi.mocked(invoke).mock.calls)).toContain("undone_at");
});

it("parent deletion promotes children on the same connection before deleting", async () => {
  await deleteTodo("parent");
  expect(invoke).toHaveBeenCalledOnce(); expect(execute).not.toHaveBeenCalled();
  const statements = (vi.mocked(invoke).mock.calls[0][1] as { statements: { query: string; values: unknown[] }[] }).statements;
  expect(statements.map(s => s.query)).toEqual(["UPDATE todo_item SET parent_id='' WHERE parent_id=$1", "DELETE FROM todo_item WHERE id = $1"]);
});
