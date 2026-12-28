import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CsvImportDialog } from "../src/components/CsvImportDialog";
import { previewCsvBill } from "../src/lib/import";
import type { FinanceImportBatch } from "../src/lib/db";
import type { Account, Txn } from "../src/lib/types";

const mockBatches: FinanceImportBatch[] = [];

vi.mock("../src/lib/db", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/db")>("../src/lib/db");
  return {
    ...actual,
    listFinanceImportBatches: vi.fn(async () => mockBatches),
  };
});

const ACCOUNTS: Account[] = [
  { id: "a1", name: "招行储蓄卡", type: "bank", balance: 5000, archived: false },
  { id: "a2", name: "支付宝", type: "wallet", balance: 300, archived: false },
];

describe("W3：CsvImportDialog 预览取消零写入、账户映射与已编辑记录撤销确认", () => {
  afterEach(() => {
    cleanup();
    mockBatches.length = 0;
    vi.clearAllMocks();
  });

  it("预览后取消零写入；映射缺失账户并确认导入时传入映射结果", async () => {
    const csv = [
      "日期,类型,分类,账户,金额,备注",
      "2026-12-01,支出,餐饮,未建银行卡,32.5,午饭",
      "2026-12-02,支出,交通,招行储蓄卡,12,地铁",
    ].join("\n");
    const preview = previewCsvBill(csv, [], ACCOUNTS, "sample.csv");

    const onCommit = vi.fn(async () => {});
    const onUndoBatch = vi.fn(async () => {});
    const onClose = vi.fn();

    render(
      <CsvImportDialog
        preview={preview}
        accounts={ACCOUNTS}
        txns={[]}
        onCommit={onCommit}
        onUndoBatch={onUndoBatch}
        onClose={onClose}
      />,
    );

    // 取消：零写入
    fireEvent.click(screen.getByRole("button", { name: "取消（不写入）" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();

    // 将「未建银行卡」映射到已有账户「支付宝」后确认导入
    const select = screen.getByLabelText("未建银行卡 映射方式") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "支付宝" } });
    fireEvent.click(screen.getByRole("button", { name: /确认导入 2 条流水/ }));

    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const [committedTxns, newAccounts, sourceName] = onCommit.mock.calls[0];
    expect(sourceName).toBe("sample.csv");
    expect(newAccounts).toEqual([]);
    expect(committedTxns[0].账户).toBe("支付宝");
    expect(committedTxns[1].账户).toBe("招行储蓄卡");
  });

  it("批次撤销对导入后已编辑记录弹出单独确认，默认仅删未改动记录", async () => {
    const t1: Txn = { id: "t1", 日期: "2026-12-01", 类型: "支出", 分类: "餐饮", 账户: "支付宝", 金额: 20, 备注: "早饭" };
    const t2Orig: Txn = { id: "t2", 日期: "2026-12-02", 类型: "支出", 分类: "交通", 账户: "支付宝", 金额: 15, 备注: "打车" };
    const t2Edited: Txn = { ...t2Orig, 金额: 18, 备注: "打车（已核对修改）" };

    mockBatches.push({
      id: "batch-1",
      sourceName: "dec.csv",
      createdAt: Date.parse("2026-12-21T08:00:00.000Z"),
      status: "active",
      undoneAt: null,
      records: [
        { id: "t1", snapshot: t1 },
        { id: "t2", snapshot: t2Orig },
      ],
    });

    const onUndoBatch = vi.fn(async () => {});
    render(
      <CsvImportDialog
        preview={null}
        accounts={ACCOUNTS}
        txns={[t1, t2Edited]}
        initialTab="batches"
        onCommit={vi.fn(async () => {})}
        onUndoBatch={onUndoBatch}
        onClose={vi.fn()}
      />,
    );

    await screen.findByText("dec.csv");
    fireEvent.click(screen.getByRole("button", { name: "撤销此批" }));

    const dialog = screen.getByRole("alertdialog", { name: "确认撤销导入批次" });
    expect(dialog.textContent).toContain("未改动原记录 1 条");
    expect(dialog.textContent).toContain("已被编辑 1 条");
    expect(dialog.textContent).toContain("打车（已核对修改）");

    // 默认按钮：仅撤销未改动（1 条）
    fireEvent.click(screen.getByRole("button", { name: "仅撤销未改动（1 条）" }));
    await waitFor(() => expect(onUndoBatch).toHaveBeenCalledWith("batch-1", ["t1"], undefined, expect.objectContaining({ expectedAbsentIds: [], expectedModifiedSnapshots: [expect.objectContaining({ id: "t2" })] })));

    // 再次打开确认并勾选已编辑记录后一并撤销（共 2 条）
    fireEvent.click(screen.getByRole("button", { name: "撤销此批" }));
    const checkbox = screen.getByRole("alertdialog").querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "一并撤销所选已编辑（共 2 条）" }));
    await waitFor(() => expect(onUndoBatch).toHaveBeenLastCalledWith("batch-1", ["t1", "t2"], [expect.objectContaining({id:"t2",备注:"打车（已核对修改）"})], expect.objectContaining({ expectedAbsentIds: [], expectedModifiedSnapshots: [] })));
  });

  it("撤销失败时提示原数据保持不变且不宣称成功；重新打开确认会从数据库读取最新流水", async () => {
    const t1: Txn = { id: "t1", 日期: "2026-12-01", 类型: "支出", 分类: "餐饮", 账户: "支付宝", 金额: 20, 备注: "早饭" };
    const t2Orig: Txn = { id: "t2", 日期: "2026-12-02", 类型: "支出", 分类: "交通", 账户: "支付宝", 金额: 15, 备注: "打车" };
    mockBatches.push({
      id: "batch-race",
      sourceName: "race.csv",
      createdAt: Date.parse("2026-12-21T08:00:00.000Z"),
      status: "active",
      undoneAt: null,
      records: [
        { id: "t1", snapshot: t1 },
        { id: "t2", snapshot: t2Orig },
      ],
    });
    // 页面 props 与数据库都可能过期：重新打开确认必须通过 loadTxns 读到最新的 300
    const loadTxns = vi.fn()
      .mockResolvedValueOnce([t1, { ...t2Orig, 金额: 18 }])
      .mockResolvedValueOnce([t1, { ...t2Orig, 金额: 300 }]);
    const onUndoBatch = vi.fn()
      .mockRejectedValueOnce(new Error("记录或批次已变化，已撤回全部操作，请重新预览"))
      .mockResolvedValueOnce(undefined);
    render(
      <CsvImportDialog
        preview={null}
        accounts={ACCOUNTS}
        txns={[t1, { ...t2Orig, 金额: 18 }]}
        initialTab="batches"
        loadTxns={loadTxns}
        onCommit={vi.fn(async () => {})}
        onUndoBatch={onUndoBatch}
        onClose={vi.fn()}
      />,
    );

    await screen.findByText("race.csv");
    fireEvent.click(screen.getByRole("button", { name: "撤销此批" }));
    let dialog = await screen.findByRole("alertdialog", { name: "确认撤销导入批次" });
    expect(dialog.textContent).toContain("¥18.00");

    fireEvent.click(dialog.querySelector('input[type="checkbox"]') as HTMLInputElement);
    fireEvent.click(screen.getByRole("button", { name: /一并撤销所选已编辑/ }));
    await waitFor(() => expect(onUndoBatch).toHaveBeenCalledWith("batch-race", ["t1", "t2"], [expect.objectContaining({ id: "t2", 金额: 18 })], expect.objectContaining({ expectedAbsentIds: [], expectedModifiedSnapshots: [] })));
    await screen.findByText(/撤销失败，原数据保持不变/);
    expect(screen.queryByText(/已撤销该批次/)).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "撤销此批" }).disabled).toBe(false));

    // 重新打开确认：显示的是数据库最新值 300，而不是旧 props 的 18
    fireEvent.click(screen.getByRole("button", { name: "撤销此批" }));
    dialog = await screen.findByRole("alertdialog", { name: "确认撤销导入批次" });
    expect(dialog.textContent).toContain("¥300.00");
    expect(dialog.textContent).not.toContain("¥18.00");
    expect(loadTxns).toHaveBeenCalledTimes(2);
  });

  it("全部记录均已编辑时不允许以 0 条未改动记录把批次直接标成已撤销", async () => {
    const orig: Txn = { id: "only", 日期: "2026-12-01", 类型: "支出", 分类: "餐饮", 账户: "支付宝", 金额: 20, 备注: "原值" };
    const edited: Txn = { ...orig, 金额: 25, 备注: "改过" };
    mockBatches.push({
      id: "batch-only-edited",
      sourceName: "only.csv",
      createdAt: Date.parse("2026-12-21T08:00:00.000Z"),
      status: "active",
      undoneAt: null,
      records: [{ id: "only", snapshot: orig }],
    });
    render(
      <CsvImportDialog
        preview={null}
        accounts={ACCOUNTS}
        txns={[edited]}
        initialTab="batches"
        onCommit={vi.fn(async () => {})}
        onUndoBatch={vi.fn(async () => {})}
        onClose={vi.fn()}
      />,
    );
    await screen.findByText("only.csv");
    fireEvent.click(screen.getByRole("button", { name: "撤销此批" }));
    const dialog = screen.getByRole("alertdialog", { name: "确认撤销导入批次" });
    const unchangedButton = screen.getByRole("button", { name: "仅撤销未改动（0 条）" }) as HTMLButtonElement;
    expect(unchangedButton.disabled).toBe(true);
    const combinedButton = screen.getByRole("button", { name: /一并撤销所选已编辑/ }) as HTMLButtonElement;
    expect(combinedButton.disabled).toBe(true);
    fireEvent.click(dialog.querySelector('input[type="checkbox"]') as HTMLInputElement);
    expect(combinedButton.disabled).toBe(false);
  });
});
