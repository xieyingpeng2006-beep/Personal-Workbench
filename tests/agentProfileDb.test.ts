// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { initDb, readAgentProfile, writeAgentProfile, saveMemory, listMemory, listSessionMemory, editMemory, deleteMemory } from "../src/lib/db";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
vi.mock("@tauri-apps/plugin-sql",()=>({default:{get:vi.fn()}}));
vi.mock("@tauri-apps/api/core",()=>({invoke:vi.fn()}));
let sqlite: InstanceType<typeof DatabaseSync>;
const event=vi.fn();
const bindings=(values:unknown[])=>Object.fromEntries(values.map((v,i)=>[String(i+1),v]));
beforeEach(async()=>{
  event.mockClear();vi.stubGlobal("window",{dispatchEvent:event});
  sqlite=new DatabaseSync(":memory:");sqlite.exec("CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE memory(id TEXT PRIMARY KEY,content TEXT,created_at INTEGER,scope TEXT NOT NULL DEFAULT 'legacy',source_session_id TEXT)");
  vi.mocked(Database.get).mockReturnValue({select:async(sql:string,values:unknown[]=[])=>sqlite.prepare(sql).all(bindings(values)),
    execute:async(sql:string,values:unknown[]=[])=>({ rowsAffected: Number(sqlite.prepare(sql).run(bindings(values)).changes) })} as unknown as Database);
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
  await expect(saveMemory(" ", "chat")).rejects.toThrow(); await expect(saveMemory("x".repeat(2001), "chat")).rejects.toThrow();
  await saveMemory("偏好中文", "chat");const [row]=await listMemory("chat");await editMemory(row.id,"偏好简短中文","chat");expect((await listMemory("chat"))[0].content).toBe("偏好简短中文");
  await deleteMemory(row.id, "chat");expect(await listMemory("chat")).toEqual([]);expect(event).toHaveBeenCalledTimes(3);
});
it("separates session and manually scoped memories, keeping legacy rows out of model reads", async () => {
  sqlite.exec("INSERT INTO memory(id,content,created_at) VALUES('old','旧记录',1)");
  await saveMemory("Chat 手动偏好", "chat");
  await saveMemory("所选会话记忆", "work", "session-a");
  await saveMemory("同模式其他会话", "work", "session-b");
  await saveMemory("Work 手动偏好", "work");
  const contents = (rows: Awaited<ReturnType<typeof listMemory>>) => rows.map(row => row.content).sort();
  expect(contents(await listSessionMemory("chat", "session-a", true))).toEqual(["Chat 手动偏好"]);
  expect(contents(await listSessionMemory("work", "session-a", true))).toEqual(["Work 手动偏好", "所选会话记忆"]);
  const [source] = await listSessionMemory("work", "session-a", false);
  expect(contents(await listSessionMemory("work", "session-a", false))).toEqual(["所选会话记忆"]);
  expect(contents(await listMemory("legacy"))).toEqual(["旧记录"]);
  await expect(editMemory(source.id, "改成别的", "chat")).rejects.toThrow();
  await expect(deleteMemory(source.id, "legacy")).rejects.toThrow();
  expect((await listSessionMemory("work", "session-a", false))[0].content).toBe("所选会话记忆");
});
