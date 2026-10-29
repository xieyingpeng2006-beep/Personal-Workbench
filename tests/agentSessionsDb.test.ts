// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { deleteAgentSessions, initDb, loadAgentSessions, saveAgentSession } from "../src/lib/db";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
vi.mock("@tauri-apps/api/core", () => ({ invoke:vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default:{ load:vi.fn() } }));
let sqlite: InstanceType<typeof DatabaseSync>;
const bindings = (values: unknown[]) => Object.fromEntries(values.map((v,i)=>[String(i+1),v]));
beforeEach(async () => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE agent_session(id TEXT PRIMARY KEY,mode TEXT,title TEXT,payload TEXT,updated_at INTEGER)");
  vi.mocked(Database.load).mockResolvedValue({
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
it("reads pin metadata from real SQLite while retaining malformed legacy records", async () => {
  sqlite.exec("INSERT INTO agent_session VALUES('broken','chat','保留记录','broken',1)");
  const values=await loadAgentSessions();
  expect(values.find(s=>s.id==="one")?.pinned).toBe(1);
  expect(values.find(s=>s.id==="two")?.pinned).toBe(0);
  expect(values.find(s=>s.id==="broken")?.title).toBe("保留记录");
});
it("deletes batches atomically and preserves every row when a delete fails", async () => {
  sqlite.exec("CREATE TRIGGER prevent_delete BEFORE DELETE ON agent_session WHEN OLD.id='two' BEGIN SELECT RAISE(ABORT,'blocked'); END");
  await expect(deleteAgentSessions(["one","two"])).rejects.toThrow("blocked");
  expect(await loadAgentSessions()).toHaveLength(2);
  sqlite.exec("DROP TRIGGER prevent_delete");
  await deleteAgentSessions(["one","one","two"]);
  expect(await loadAgentSessions()).toEqual([]);
});
