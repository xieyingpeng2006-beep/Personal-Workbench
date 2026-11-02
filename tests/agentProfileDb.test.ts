// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { initDb, readAgentProfile, writeAgentProfile, saveMemory, listMemory, editMemory, deleteMemory } from "../src/lib/db";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
vi.mock("@tauri-apps/plugin-sql",()=>({default:{load:vi.fn()}}));
vi.mock("@tauri-apps/api/core",()=>({invoke:vi.fn()}));
let sqlite: InstanceType<typeof DatabaseSync>;
const event=vi.fn();
const bindings=(values:unknown[])=>Object.fromEntries(values.map((v,i)=>[String(i+1),v]));
beforeEach(async()=>{
  event.mockClear();vi.stubGlobal("window",{dispatchEvent:event});
  sqlite=new DatabaseSync(":memory:");sqlite.exec("CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE memory(id TEXT PRIMARY KEY,content TEXT,created_at INTEGER)");
  vi.mocked(Database.load).mockResolvedValue({select:async(sql:string,values:unknown[]=[])=>sqlite.prepare(sql).all(bindings(values)),execute:async(sql:string,values:unknown[]=[])=>sqlite.prepare(sql).run(bindings(values))} as unknown as Database);
  await initDb();
});
afterEach(()=>{sqlite.close();vi.unstubAllGlobals();});
it("preserves the previous profile and emits no success event when SQLite rejects a write",async()=>{
  expect(await readAgentProfile()).toBeNull(); await writeAgentProfile('{"name":"鲸鱼娘"}');event.mockClear();
  sqlite.exec("CREATE TRIGGER reject_profile BEFORE UPDATE ON meta BEGIN SELECT RAISE(ABORT,'disk full'); END");
  await expect(writeAgentProfile('{"name":"new"}')).rejects.toThrow("disk full");
  expect(await readAgentProfile()).toBe('{"name":"鲸鱼娘"}');expect(event).not.toHaveBeenCalled();
});
it("persists, edits and deletes actual SQLite memory rows while rejecting blank or oversized input",async()=>{
  await expect(saveMemory(" ")).rejects.toThrow(); await expect(saveMemory("x".repeat(2001))).rejects.toThrow();
  await saveMemory("偏好中文");const [row]=await listMemory();await editMemory(row.id,"偏好简短中文");expect((await listMemory())[0].content).toBe("偏好简短中文");
  await deleteMemory(row.id);expect(await listMemory()).toEqual([]);expect(event).toHaveBeenCalledTimes(3);
});
