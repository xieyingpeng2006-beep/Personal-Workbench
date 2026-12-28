// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import {
  deleteAgentSessions,
  deleteMemory,
  editMemory,
  initDb,
  listMemoryPage,
  listSessionMemoriesByIds,
  listSessionMemory,
  revokeAllMemoryRemoteShares,
  saveAgentSession,
  saveMemory,
  setMemoryRemoteShare,
} from "../src/lib/db";
import {
  createMemoryShareMeta,
  defaultAgentPermissions,
  isMemoryShareValid,
  updateCategoryPermission,
} from "../src/lib/agentPermissions";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let sqlite: InstanceType<typeof DatabaseSync>;
const bindings = (values: unknown[]) => Object.fromEntries(values.map((v, i) => [String(i + 1), v]));

describe("W2：记忆分页、筛选、逐条授权与会话删除语义", () => {
  beforeEach(async () => {
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`
      CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);
      CREATE TABLE agent_session(id TEXT PRIMARY KEY,mode TEXT,title TEXT,payload TEXT,updated_at INTEGER);
      CREATE TABLE memory(
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL DEFAULT 0,
        scope TEXT NOT NULL DEFAULT 'legacy',
        source_session_id TEXT,
        category TEXT NOT NULL DEFAULT '通用',
        origin TEXT NOT NULL DEFAULT 'manual',
        share_remote INTEGER NOT NULL DEFAULT 0,
        share_meta TEXT
      );
    `);
    vi.mocked(Database.get).mockReturnValue({
      select: async (sql: string, values: unknown[] = []) => sqlite.prepare(sql).all(bindings(values)),
      execute: async (sql: string, values: unknown[] = []) => ({
        rowsAffected: Number(sqlite.prepare(sql).run(bindings(values)).changes),
      }),
    } as unknown as Database);
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "execute_transaction") throw Error("unexpected command");
      const { statements } = args as { statements: { query: string; values: unknown[] }[] };
      sqlite.exec("BEGIN");
      try {
        for (const s of statements) sqlite.prepare(s.query).run(bindings(s.values));
        sqlite.exec("COMMIT");
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    });
    await initDb();
  });

  afterEach(() => {
    sqlite.close();
    vi.unstubAllGlobals();
  });

  it("每个范围放入 151 条记录后，稳定分页与搜索可精准定位并删除最早记录，且 chat/work/legacy 严格隔离", async () => {
    for (const scope of ["chat", "work", "legacy"] as const) {
      for (let i = 1; i <= 151; i++) {
        sqlite
          .prepare("INSERT INTO memory(id,content,created_at,scope,category,origin) VALUES(?,?,?,?,?,?)")
          .run(`${scope}-${i}`, `${scope}-记忆-${i}`, i, scope, i === 1 ? "工作" : "通用", i % 2 === 0 ? "session" : "manual");
      }
    }
    for (const scope of ["chat", "work", "legacy"] as const) {
      const firstPage = await listMemoryPage({ scope, page: 1, pageSize: 25 });
      expect(firstPage.total).toBe(151);
      expect(firstPage.totalPages).toBe(7);
      expect(firstPage.items).toHaveLength(25);
      expect(firstPage.items[0].id).toBe(`${scope}-151`);

      const lastPage = await listMemoryPage({ scope, page: 7, pageSize: 25 });
      expect(lastPage.items).toHaveLength(1);
      expect(lastPage.items[0].id).toBe(`${scope}-1`);

      // 搜索与分类筛选定位第 1 条
      const found = await listMemoryPage({ scope, query: `${scope}-记忆-1`, category: "工作", page: 1, pageSize: 25 });
      expect(found.items.map((r) => r.id)).toEqual([`${scope}-1`]);

      // 删除后总数为 150，不再召回
      await deleteMemory(`${scope}-1`, scope);
      const after = await listMemoryPage({ scope, query: `${scope}-记忆-1`, category: "工作", page: 1, pageSize: 25 });
      expect(after.total).toBe(0);
      expect((await listMemoryPage({ scope, page: 1, pageSize: 25 })).total).toBe(150);
    }
    // 范围隔离校验
    const chatSearch = await listMemoryPage({ scope: "chat", query: "work-记忆", page: 1, pageSize: 25 });
    expect(chatSearch.total).toBe(0);
  });

  it("逐条授权绑定模型与内容哈希，敏感内容被拒绝，编辑与撤权后失效且不可恢复", async () => {
    const target = { provider: "deepseek", model: "deepseek-flash" };
    const perms = updateCategoryPermission(defaultAgentPermissions(), "memory", { remote: true }, target);
    const id = await saveMemory("开会尽量安排在上午", "chat", undefined, { category: "偏好", origin: "manual" });
    const secId = await saveMemory("密码：MySecretPass123456", "chat", undefined, { category: "通用", origin: "manual" });

    // 敏感记忆禁止开启远程共享
    await expect(
      setMemoryRemoteShare(secId, "chat", true, JSON.stringify(createMemoryShareMeta("密码：MySecretPass123456", perms, target))),
    ).rejects.toThrow(/敏感|密钥|密码/);

    // 正常记忆授权后生效
    const meta = createMemoryShareMeta("开会尽量安排在上午", perms, target);
    await setMemoryRemoteShare(id, "chat", true, JSON.stringify(meta));
    let page = await listMemoryPage({ scope: "chat", shareState: "remote" });
    expect(page.items.map((r) => r.id)).toEqual([id]);
    expect(isMemoryShareValid(page.items[0], perms, target)).toBe(true);
    // 切换模型后立即失效
    expect(isMemoryShareValid(page.items[0], perms, { provider: "kimi", model: "kimi-k2" })).toBe(false);
    // 列表筛选必须与标签使用同一有效性判断：失效授权不能混进“已授权远程”，应回到仅本机
    const stalePage = await listMemoryPage({
      scope: "chat",
      shareState: "remote",
      isShareValid: (row) => isMemoryShareValid(row, perms, { provider: "kimi", model: "kimi-k2" }),
    });
    expect(stalePage.total).toBe(0);
    const localPage = await listMemoryPage({
      scope: "chat",
      shareState: "local",
      isShareValid: (row) => isMemoryShareValid(row, perms, { provider: "kimi", model: "kimi-k2" }),
    });
    expect(localPage.items.map((r) => r.id)).toContain(id);

    // 编辑正文自动清空 share_remote / share_meta
    await editMemory(id, "开会尽量安排在下午", "chat", { category: "工作" });
    page = await listMemoryPage({ scope: "chat", shareState: "remote" });
    expect(page.total).toBe(0);

    // 再次授权然后全局撤权
    const meta2 = createMemoryShareMeta("开会尽量安排在下午", perms, target);
    await setMemoryRemoteShare(id, "chat", true, JSON.stringify(meta2));
    await revokeAllMemoryRemoteShares();
    expect((await listMemoryPage({ scope: "chat", shareState: "remote" })).total).toBe(0);
  });

  it("删除会话默认保留独立记忆并解除绑定；选择联删时只删关联会话记忆而不删手动独立记忆", async () => {
    await saveAgentSession({ id: "s-keep", mode: "chat", title: "会话A", updated: 10, chat: [], history: [], plan: [], artifacts: [] });
    await saveAgentSession({ id: "s-del", mode: "chat", title: "会话B", updated: 20, chat: [], history: [], plan: [], artifacts: [] });
    const manualId = await saveMemory("手动独立记忆", "chat");
    const keepMemId = await saveMemory("会话A的确认记忆", "chat", "s-keep");
    const delMemId = await saveMemory("会话B的确认记忆", "chat", "s-del");

    expect((await listSessionMemoriesByIds(["s-keep"])).map((m) => m.id)).toEqual([keepMemId]);

    // 1. 默认保留模式删会话A
    await deleteAgentSessions(["s-keep"], "keep");
    // 旧会话 ID 查不到绑定记录
    expect(await listSessionMemory("chat", "s-keep", false)).toEqual([]);
    // 设置列表仍可见该条记忆，且保留 origin='session'、已解除 source_session_id
    const listAfterKeep = await listMemoryPage({ scope: "chat" });
    const detached = listAfterKeep.items.find((m) => m.id === keepMemId);
    expect(detached).toBeTruthy();
    expect(detached?.origin).toBe("session");
    expect(detached?.source_session_id).toBeNull();

    // 2. 联删模式删会话B
    await deleteAgentSessions(["s-del"], "delete");
    expect(await listSessionMemory("chat", "s-del", false)).toEqual([]);
    const listAfterDel = await listMemoryPage({ scope: "chat" });
    expect(listAfterDel.items.some((m) => m.id === delMemId)).toBe(false);
    // 手动记忆绝不误删
    expect(listAfterDel.items.some((m) => m.id === manualId)).toBe(true);
    expect(listAfterDel.items.some((m) => m.id === keepMemId)).toBe(true);
  });
});
