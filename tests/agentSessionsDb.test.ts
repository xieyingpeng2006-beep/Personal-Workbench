// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { deleteAgentSessions, initDb, loadAgentSession, loadAgentSessions, saveAgentSession } from "../src/lib/db";
import { importDeepSeekSessions, type AgentSession } from "../src/lib/agentConversation";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
vi.mock("@tauri-apps/api/core", () => ({ invoke:vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default:{ get:vi.fn() } }));
let sqlite: InstanceType<typeof DatabaseSync>;
const bindings = (values: unknown[]) => Object.fromEntries(values.map((v,i)=>[String(i+1),v]));
beforeEach(async () => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE agent_session(id TEXT PRIMARY KEY,mode TEXT,title TEXT,payload TEXT,updated_at INTEGER); CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT)");
  vi.mocked(Database.get).mockReturnValue({
    select:async (sql:string,values:unknown[]=[])=>sqlite.prepare(sql).all(bindings(values)),
    execute:async (sql:string,values:unknown[]=[])=>sqlite.prepare(sql).run(bindings(values)),
  } as unknown as Database);
  vi.mocked(invoke).mockImplementation(async (command,args) => {
    if(command!=="execute_transaction") throw Error("unexpected command");
    const { statements }=args as {statements:{query:string;values:unknown[]}[]};
    sqlite.exec("BEGIN");
    try { for(const s of statements) sqlite.prepare(s.query).run(bindings(s.values)); sqlite.exec("COMMIT"); }
    catch(e) {sqlite.exec("ROLLBACK"); throw e;}
  });
  await initDb();
  for(const id of ["one","two"]) await saveAgentSession({id,mode:"chat",title:id,updated:10,chat:[],history:[],plan:[],artifacts:[],pinned:id==="one"});
});
afterEach(()=>sqlite.close());
it("updates only imported IDs, retaining local metadata and skipping collisions and duplicate revisions", async () => {
  const source: AgentSession = { id: "deepseek-web:one", mode: "chat", origin: "deepseek-web", title: "云端", updated: 50, chat: [], history: [], plan: [], artifacts: [] };
  await saveAgentSession({ ...source, title: "本地标题", titleLocked: true, pinned: true, updated: 1 });
  await saveAgentSession({ ...source, id: "deepseek-web:collision", origin: undefined, updated: 2 });
  const select = vi.spyOn(Database.get("sqlite:workbench.db"), "select");
  expect(await importDeepSeekSessions([source, { ...source, updated: 10 }, { ...source, id: "deepseek-web:collision" }])).toBe(1);
  expect(select).toHaveBeenCalledTimes(1);
  expect(select.mock.calls[0][1]).toEqual([source.id, "deepseek-web:collision"]);
  const saved = sqlite.prepare("SELECT payload FROM agent_session WHERE id=?").get(source.id);
  expect(JSON.parse(saved.payload)).toMatchObject({ title: "本地标题", titleLocked: true, pinned: true, updated: 50 });
  expect(await importDeepSeekSessions([source])).toBe(0);
});
it("loads and saves Agent data after the frontend DB module is re-evaluated", async () => {
  const profile = '{"name":"旧助手配置"}';
  sqlite.prepare("INSERT INTO meta VALUES ('agent_profile', ?)").run(profile);
  vi.resetModules();
  const db = await import("../src/lib/db");
  expect(db.isDbReady()).toBe(false);
  expect(await db.readAgentProfile()).toBe(profile);
  expect(await db.loadAgentSessions()).toHaveLength(2);
  const session = await db.loadAgentSession("one");
  await db.saveAgentSession({ ...session, title: "会话仍可保存" });
  expect((await db.loadAgentSession("one")).title).toBe("会话仍可保存");
});
it("reads pin metadata from real SQLite while retaining malformed legacy records", async () => {
  sqlite.exec("INSERT INTO agent_session VALUES('broken','chat','保留记录','broken',1)");
  const values=await loadAgentSessions();
  expect(values.find(s=>s.id==="one")?.pinned).toBe(1);
  expect(values.find(s=>s.id==="two")?.pinned).toBe(0);
  expect(values.find(s=>s.id==="broken")?.title).toBe("保留记录");
});
it("rejects a mismatched payload ID before it can overwrite another session", async () => {
  sqlite.exec("UPDATE agent_session SET payload=json_set(payload,'$.id','two') WHERE id='one'");
  await expect(loadAgentSession("one")).rejects.toThrow("损坏");
  expect((await loadAgentSession("two")).title).toBe("two");
});
it("deletes batches atomically and preserves every row when a delete fails", async () => {
  sqlite.exec("CREATE TRIGGER prevent_delete BEFORE DELETE ON agent_session WHEN OLD.id='two' BEGIN SELECT RAISE(ABORT,'blocked'); END");
  await expect(deleteAgentSessions(["one","two"])).rejects.toThrow("blocked");
  expect(await loadAgentSessions()).toHaveLength(2);
  sqlite.exec("DROP TRIGGER prevent_delete");
  await deleteAgentSessions(["one","one","two"]);
  expect(await loadAgentSessions()).toEqual([]);
});
