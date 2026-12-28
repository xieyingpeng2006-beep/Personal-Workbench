// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import { buildTxnCsv } from "../src/lib/export";
import {
  decodeCsvBytes,
  importCsvBill,
  previewCsvBill,
  resolveCsvImportSelection,
} from "../src/lib/import";
import {
  commitFinanceImportBatch,
  initDb,
  listFinanceImportBatches,
  loadAllFromDb,
  planFinanceBatchUndo,
  undoFinanceImportBatch,
  upsertTxn,
} from "../src/lib/db";
import type { Account, Txn, TxnInput } from "../src/lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("W3：财务 CSV 六列往返、第三方兼容、预览与批次原子撤销", () => {
  const existingAccounts: Account[] = [
    { id: "acc-1", name: "饭卡", type: "电子钱包", balance: 200, archived: false },
    { id: "acc-2", name: "微信", type: "电子钱包", balance: 500, archived: false },
  ];

  it("自家六列格式导出再导入逐字段一致（含 BOM、引号、逗号、跨行备注）", () => {
    const sample: Txn[] = [
      { id: "t1", 类型: "支出", 金额: 36.5, 分类: "餐饮", 账户: "饭卡", 日期: "2026-12-20", 备注: "午餐" },
      { id: "t2", 类型: "支出", 金额: 128, 分类: "购物", 账户: "微信", 日期: "2026-12-21", 备注: '买 "书", 文具\n第二行备注' },
    ];
    const csv = buildTxnCsv(sample);
    expect(csv.startsWith("\ufeff")).toBe(true);

    // 解码含 UTF-8 BOM 的原始字节
    const decoded = decodeCsvBytes(new TextEncoder().encode(csv));
    const preview = previewCsvBill(decoded, [], existingAccounts, "记账流水-2026-12-21.csv");
    expect(preview.format).toBe("hourchord");
    expect(preview.issues).toEqual([]);
    expect(preview.missingAccounts).toEqual([]);
    expect(preview.validRows).toHaveLength(2);
    expect(preview.validRows[0].input).toEqual({
      类型: "支出",
      金额: 36.5,
      分类: "餐饮",
      账户: "饭卡",
      日期: "2026-12-20",
      备注: "午餐",
    });
    expect(preview.validRows[1].input.备注).toBe('买 "书", 文具\n第二行备注');

    // 兼容旧同步入口 importCsvBill 同样保持逐字段一致
    const legacyRows: TxnInput[] = [];
    importCsvBill(csv, (_k, input) => {
      legacyRows.push(input);
      return "id";
    }, () => {});
    expect(legacyRows[0]).toEqual(preview.validRows[0].input);
    expect(legacyRows[1].备注).toBe('买 "书", 文具\n第二行备注');
  });

  it("第三方账单正确处理前置说明行、退款、重复、负数、无效日期和账户缺失映射", () => {
    const existingTxn: Txn = {
      id: "old-1",
      类型: "支出",
      金额: 18.5,
      分类: "交通",
      账户: "微信",
      日期: "2026-12-19",
      备注: "地铁",
    };
    const csv = [
      "微信支付账单明细",
      "交易时间,交易分类,交易对方,商品说明,收/支,金额(元),支付方式,当前状态",
      "2026-12-19 08:30:00,交通,地铁,地铁,支出,¥18.50,微信,支付成功",
      "2026-12-20 12:10:00,餐饮,食堂,套餐,支出,¥25.00,校园卡,支付成功",
      "2026-12-20 12:10:00,餐饮,食堂,套餐,支出,¥25.00,校园卡,支付成功",
      "2026-12-20 15:00:00,购物,店铺,退货,退款,¥99.00,微信,已全额退款",
      "2026-12-20 16:00:00,餐饮,小店,异常负额,支出,-12.00,微信,支付成功",
      "2026-02-31 10:00:00,餐饮,小店,错日,支出,10.00,微信,支付成功",
      "2025-02-29 10:00:00,餐饮,小店,非闰年,支出,10.00,微信,支付成功",
      "2026-12-21 09:00:00,收入,公司,补贴,收入,200.00,/,支付成功",
    ].join("\r\n");

    const preview = previewCsvBill(csv, [existingTxn], existingAccounts, "wechat.csv");
    expect(preview.format).toBe("third_party");
    expect(preview.headerLine).toBe(2);
    // 有效行：已有重复(1) + 食堂(1) + 批内重复食堂(1) + 补贴(1) = 4
    expect(preview.validRows).toHaveLength(4);
    expect(preview.validRows[0].duplicate).toBe(true);
    expect(preview.validRows[0].duplicateReason).toContain("已有流水");
    expect(preview.validRows[0].selected).toBe(false);
    expect(preview.validRows[1].duplicate).toBe(false);
    expect(preview.validRows[1].accountStatus).toBe("missing");
    expect(preview.validRows[2].duplicate).toBe(true);
    expect(preview.validRows[2].duplicateReason).toContain("第 4 行");
    expect(preview.validRows[3].accountStatus).toBe("empty");
    expect(preview.missingAccounts).toEqual(["校园卡", ""]);

    // 逐行问题清单包含：退款 + 负数 + 2026-02-31 + 2025-02-29 = 4 条
    expect(preview.issues).toHaveLength(4);
    expect(preview.issues.some((i) => i.reason.includes("退款"))).toBe(true);
    expect(preview.issues.some((i) => i.reason.includes("负数"))).toBe(true);
    expect(preview.issues.filter((i) => i.reason.includes("日期无效"))).toHaveLength(2);

    // 映射：校园卡 → 自动新建；空账户 → 映射到微信
    const selected = new Set(preview.validRows.filter((r) => r.selected).map((r) => r.rowKey));
    const resolved = resolveCsvImportSelection(
      preview,
      selected,
      {
        校园卡: { mode: "create", targetName: "校园卡" },
        "": { mode: "map", targetName: "微信" },
      },
      "微信",
      existingAccounts,
    );
    expect(resolved.newAccounts.map((a) => a.name)).toEqual(["校园卡"]);
    expect(resolved.txns).toHaveLength(2);
    expect(resolved.txns[0].账户).toBe("校园卡");
    expect(resolved.txns[1].账户).toBe("微信");
  });

  describe("SQLite 原子提交、整批失败零残留与批次精准撤销", () => {
    let sqlite: InstanceType<typeof DatabaseSync>;
    const bindings = (values: unknown[]) => Object.fromEntries(values.map((v, i) => [String(i + 1), v]));

    beforeEach(async () => {
      sqlite = new DatabaseSync(":memory:");
      sqlite.exec(`
        CREATE TABLE schedule_event (id TEXT PRIMARY KEY, title TEXT, date TEXT, start_time TEXT, end_time TEXT, all_day INTEGER, location TEXT, note TEXT, remind INTEGER, attachments TEXT);
        CREATE TABLE todo_item (id TEXT PRIMARY KEY, title TEXT, priority TEXT, due_date TEXT, status TEXT, note TEXT, parent_id TEXT, focus INTEGER, attachments TEXT, timing TEXT);
        CREATE TABLE txn (id TEXT PRIMARY KEY, kind TEXT NOT NULL, amount REAL NOT NULL, category TEXT NOT NULL, account TEXT NOT NULL, date TEXT NOT NULL, note TEXT NOT NULL);
        CREATE TABLE account (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, balance REAL NOT NULL, archived INTEGER NOT NULL);
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE finance_import_batch (id TEXT PRIMARY KEY NOT NULL, source_name TEXT NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active', undone_at INTEGER, records_json TEXT NOT NULL);
      `);
      vi.mocked(Database.get).mockReturnValue({
        select: async (sql: string, values: unknown[] = []) => sqlite.prepare(sql).all(bindings(values)),
        execute: async (sql: string, values: unknown[] = []) => ({
          rowsAffected: Number(sqlite.prepare(sql).run(bindings(values)).changes),
        }),
      } as unknown as Database);
      vi.mocked(invoke).mockImplementation(async (command, args) => {
        if (command !== "execute_transaction") throw Error("unexpected command");
        const { statements } = args as { statements: { query: string; values: unknown[]; expectedRows?: number }[] };
        sqlite.exec("BEGIN");
        try {
          for (const s of statements) {
            const changed = Number(sqlite.prepare(s.query).run(bindings(s.values)).changes);
            if (s.expectedRows !== undefined && changed !== s.expectedRows)
              throw Error("记录或批次已变化，已撤回全部操作，请重新预览");
          }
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
    });

    it("整批提交中途失败时整体回滚零残留", async () => {
      sqlite.exec("CREATE TRIGGER fail_batch BEFORE INSERT ON finance_import_batch BEGIN SELECT RAISE(ABORT,'disk error'); END");
      const txns: Txn[] = [
        { id: "b-t1", 类型: "支出", 金额: 36.5, 分类: "餐饮", 账户: "新饭卡", 日期: "2026-12-20", 备注: "午餐" },
      ];
      const newAcc: Account[] = [{ id: "acc-new", name: "新饭卡", type: "电子钱包", balance: 0, archived: false }];
      await expect(commitFinanceImportBatch(txns, newAcc, "bill.csv")).rejects.toThrow("disk error");
      const loaded = await loadAllFromDb();
      expect(loaded.txn).toEqual([]);
      expect(loaded.accounts).toEqual([]);
      expect(await listFinanceImportBatches()).toEqual([]);
    });

    it("撤销仅移除该批未改动记录，已编辑记录单独区分且不误删批外流水", async () => {
      // 批外原有记录
      await upsertTxn({ id: "outside", 类型: "支出", 金额: 10, 分类: "交通", 账户: "微信", 日期: "2026-12-18", 备注: "批外" });

      const batchTxns: Txn[] = [
        { id: "imp-1", 类型: "支出", 金额: 36.5, 分类: "餐饮", 账户: "饭卡", 日期: "2026-12-20", 备注: "午餐" },
        { id: "imp-2", 类型: "支出", 金额: 50, 分类: "购物", 账户: "饭卡", 日期: "2026-12-20", 备注: "日用品" },
      ];
      const batch = await commitFinanceImportBatch(batchTxns, [], "2026-12.csv");
      expect((await listFinanceImportBatches())).toHaveLength(1);

      // 用户后续修改了 imp-2 的金额和备注
      await upsertTxn({ ...batchTxns[1], 金额: 68, 备注: "日用品（已编辑）" });

      const currentState = await loadAllFromDb();
      const plan = planFinanceBatchUndo(batch, currentState.txn);
      expect(plan.unchanged.map((t) => t.id)).toEqual(["imp-1"]);
      expect(plan.modified.map((m) => m.current.id)).toEqual(["imp-2"]);
      expect(plan.alreadyDeleted).toEqual([]);

      // 仅撤销未改动记录（保留已编辑的 imp-2 和批外的 outside）
      await undoFinanceImportBatch(batch.id, plan.unchanged.map((t) => t.id));
      const afterUndo = await loadAllFromDb();
      expect(afterUndo.txn.map((t) => t.id).sort()).toEqual(["imp-2", "outside"]);
      const batchesAfter = await listFinanceImportBatches();
      expect(batchesAfter[0].status).toBe("undone");
    });

    it("撤销在预检后到事务前再次编辑时整批回滚，并拒绝过期的确认快照", async () => {
      const txns: Txn[] = [
        { id: "race-1", 类型: "支出", 金额: 25, 分类: "餐饮", 账户: "饭卡", 日期: "2026-12-20", 备注: "一" },
        { id: "race-2", 类型: "支出", 金额: 30, 分类: "购物", 账户: "饭卡", 日期: "2026-12-20", 备注: "二" },
      ];
      const batch = await commitFinanceImportBatch(txns, [], "race.csv");

      // 预览后另一个窗口把 race-2 改成 300：未确认时拒绝删除
      await upsertTxn({ ...txns[1], 金额: 300 });
      await expect(undoFinanceImportBatch(batch.id, ["race-1", "race-2"])).rejects.toThrow(/已被编辑/);
      expect((await loadAllFromDb()).txn.map((t) => t.id).sort()).toEqual(["race-1", "race-2"]);

      // 用户确认 300 后，事务开始前又变成 400：事务内 expectedRows 不满足，整批回滚
      const original = vi.mocked(invoke).getMockImplementation()!;
      vi.mocked(invoke).mockImplementation(async (command, args) => {
        if (command === "execute_transaction") sqlite.prepare("UPDATE txn SET amount=400 WHERE id='race-2'").run();
        return original(command, args);
      });
      await expect(
        undoFinanceImportBatch(batch.id, ["race-1", "race-2"], { confirmedSnapshots: [{ ...txns[1], 金额: 300 }] }),
      ).rejects.toThrow(/已变化/);
      expect((await loadAllFromDb()).txn.map((t) => t.金额).sort((a, b) => a - b)).toEqual([25, 400]);
      expect((await listFinanceImportBatches())[0].status).toBe("active");
    });
  });
});
