import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "../lib/locale";
import {
  resolveCsvImportSelection,
  type AccountMappingChoice,
  type CsvImportPreview,
} from "../lib/import";
import * as db from "../lib/db";
import type { FinanceBatchUndoPlan, FinanceImportBatch } from "../lib/db";
import { money, type Account, type AccountInput, type Txn, type TxnInput } from "../lib/types";
import { transactionAccounts } from "../lib/finance";
import { Icon } from "../lib/icons";

export function CsvImportDialog({
  preview,
  accounts,
  txns,
  initialTab = "preview",
  onCommit,
  onUndoBatch,
  loadTxns,
  onClose,
}: {
  preview: CsvImportPreview | null;
  accounts: Account[];
  txns: Txn[];
  initialTab?: "preview" | "batches";
  onCommit: (txns: TxnInput[], newAccounts: AccountInput[], sourceName: string) => Promise<void>;
  onUndoBatch: (
    batchId: string,
    deleteTxnIds: string[],
    confirmedSnapshots?: Txn[],
    expected?: { expectedAbsentIds?: string[]; expectedModifiedSnapshots?: Txn[] },
  ) => Promise<void>;
  /** 打开撤销确认前从数据库重新读取最新流水；缺省时退回当前页面状态（仅用于旧调用方/测试）。 */
  loadTxns?: () => Promise<Txn[]>;
  onClose: () => void;
}) {
  const { t: ui } = useLocale();
  const [tab, setTab] = useState<"preview" | "batches">(preview ? initialTab : "batches");
  const availableAccounts = useMemo(() => transactionAccounts(accounts), [accounts]);
  const defaultAccount = availableAccounts[0] || "现金";

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(preview?.validRows.filter((r) => r.selected).map((r) => r.rowKey) ?? []),
  );
  const [mappings, setMappings] = useState<Record<string, AccountMappingChoice>>(() => {
    const init: Record<string, AccountMappingChoice> = {};
    for (const missing of preview?.missingAccounts ?? []) {
      if (!missing) {
        init[""] = { mode: "map", targetName: defaultAccount };
      } else {
        init[missing] = { mode: "create", targetName: missing };
      }
    }
    return init;
  });
  const BATCH_PAGE_SIZE = 20;
  const [batches, setBatches] = useState<FinanceImportBatch[]>([]);
  const [batchTotal, setBatchTotal] = useState(0);
  const [batchQuery, setBatchQuery] = useState("");
  const [loadingBatches, setLoadingBatches] = useState(false);
  const batchReqRef = useRef(0);
  const [undoPlan, setUndoPlan] = useState<FinanceBatchUndoPlan | null>(null);
  const [alsoDeleteModified, setAlsoDeleteModified] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (preview) {
      setSelectedKeys(new Set(preview.validRows.filter((r) => r.selected).map((r) => r.rowKey)));
      const next: Record<string, AccountMappingChoice> = {};
      for (const missing of preview.missingAccounts) {
        next[missing] = missing
          ? { mode: "create", targetName: missing }
          : { mode: "map", targetName: defaultAccount };
      }
      setMappings(next);
      setTab("preview");
    }
  }, [preview, defaultAccount]);

  const loadBatches = async (options?: { append?: boolean; query?: string }) => {
    const reqId = ++batchReqRef.current;
    const q = options?.query !== undefined ? options.query : batchQuery;
    const offset = options?.append ? batches.length : 0;
    setLoadingBatches(true);
    try {
      if ("listFinanceImportBatches" in db && typeof db.listFinanceImportBatches === "function") {
        const list = await db.listFinanceImportBatches({ limit: BATCH_PAGE_SIZE, offset, query: q || undefined });
        if (batchReqRef.current !== reqId) return;
        setBatches((prev) => (options?.append ? [...prev, ...list] : list));
        if ("countFinanceImportBatches" in db && typeof db.countFinanceImportBatches === "function") {
          const total = await db.countFinanceImportBatches(q || undefined);
          if (batchReqRef.current === reqId) setBatchTotal(total);
        } else {
          setBatchTotal((prev) => (options?.append ? prev + list.length : list.length));
        }
      }
    } catch (err) {
      if (batchReqRef.current === reqId) setError(String(err));
    } finally {
      if (batchReqRef.current === reqId) setLoadingBatches(false);
    }
  };

  useEffect(() => {
    if (tab === "batches") void loadBatches({ append: false, query: batchQuery });
  }, [tab, batchQuery]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [busy, onClose]);

  const resolved = useMemo(() => {
    if (!preview) return { txns: [], newAccounts: [] };
    return resolveCsvImportSelection(preview, selectedKeys, mappings, defaultAccount, accounts);
  }, [preview, selectedKeys, mappings, defaultAccount, accounts]);

  const dupCount = preview?.validRows.filter((r) => r.duplicate).length ?? 0;

  const toggleRow = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const confirmImport = async () => {
    if (!preview || busy || !resolved.txns.length) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await onCommit(resolved.txns, resolved.newAccounts, preview.sourceName);
      setStatus(ui(`已导入 ${resolved.txns.length} 条流水`, `Imported ${resolved.txns.length} transactions.`));
      setTab("batches");
      await loadBatches();
    } catch (err) {
      setError(ui("导入失败，已全部回滚，原数据保持不变：", "Import failed and rolled back: ") + String(err));
    } finally {
      setBusy(false);
    }
  };

  const startUndo = (batch: FinanceImportBatch) => {
    if (busy) return;
    setError("");
    setStatus("");
    if (!loadTxns) {
      setUndoPlan(db.planFinanceBatchUndo(batch, txns));
      setAlsoDeleteModified(new Set());
      return;
    }
    // 冲突回滚后再次预览必须基于数据库最新值，而不是可能已过期的页面 props。
    setBusy(true);
    void (async () => {
      try {
        const fresh = await loadTxns();
        setUndoPlan(db.planFinanceBatchUndo(batch, fresh));
        setAlsoDeleteModified(new Set());
      } catch (err) {
        setError(ui("无法读取最新流水，未打开撤销确认：", "Could not read latest transactions: ") + String(err));
      } finally {
        setBusy(false);
      }
    })();
  };

  const executeUndo = async (includeModified: boolean) => {
    if (!undoPlan || busy) return;
    setBusy(true);
    setError("");
    try {
      const confirmedIds = includeModified ? [...alsoDeleteModified] : [];
      const deleteIds = [
        ...undoPlan.unchanged.map((t) => t.id),
        ...confirmedIds,
      ];
      const expected = {
        expectedAbsentIds: undoPlan.alreadyDeleted.map((t) => t.id),
        expectedModifiedSnapshots: undoPlan.modified
          .filter(({ current }) => !confirmedIds.includes(current.id))
          .map(({ current }) => current),
      };
      if (confirmedIds.length) {
        await onUndoBatch(undoPlan.batch.id, deleteIds, undoPlan.modified.filter(({ current }) => confirmedIds.includes(current.id)).map(({ current }) => current), expected);
      } else {
        await onUndoBatch(undoPlan.batch.id, deleteIds, undefined, expected);
      }
      setUndoPlan(null);
      setAlsoDeleteModified(new Set());
      setStatus(ui(`已撤销该批次，共移除 ${deleteIds.length} 条记录`, `Undid batch and removed ${deleteIds.length} records.`));
      await loadBatches({ append: false });
    } catch (err) {
      setError(ui("撤销失败，原数据保持不变：", "Undo failed: ") + String(err));
      setUndoPlan(null);
      setAlsoDeleteModified(new Set());
      await loadBatches({ append: false });
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="modal-mask show" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal csv-import-dialog" role="dialog" aria-modal="true" aria-label={ui("账单 CSV 导入与批次管理", "CSV import preview and batches")}>
        <header className="csv-dialog-head">
          <h3>{ui("账单 CSV 导入与批次历史", "CSV Statement Import & History")}</h3>
          <button type="button" className="icon-btn" aria-label={ui("关闭", "Close")} disabled={busy} onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </header>

        <div className="agent-profile-tabs" role="group" aria-label={ui("CSV 导入视图", "CSV import tabs")}>
          {preview && (
            <button type="button" aria-pressed={tab === "preview"} disabled={busy} onClick={() => setTab("preview")}>
              {ui("导入预览", "Import preview")}
            </button>
          )}
          <button type="button" aria-pressed={tab === "batches"} disabled={busy} onClick={() => setTab("batches")}>
            {ui("导入批次与撤销", "Import history & undo")}
          </button>
        </div>

        <div className="csv-dialog-body">
          {tab === "preview" && preview && (
            <>
              <div className="csv-summary-bar" role="status">
                <span className="tag tag-soft">
                  {preview.format === "hourchord" ? ui("识别：时弦六列格式", "Detected: Hourchord 6-column CSV") : ui("识别：第三方账单格式", "Detected: Third-party CSV")}
                </span>
                <span>{preview.sourceName}</span>
                <span>{ui(`数据行 ${preview.totalDataRows} · 可导入 ${preview.validRows.length} · 已选 ${resolved.txns.length} · 疑重 ${dupCount} · 问题/跳过 ${preview.issues.length}`,
                  `Rows ${preview.totalDataRows} · Valid ${preview.validRows.length} · Selected ${resolved.txns.length} · Duplicates ${dupCount} · Issues ${preview.issues.length}`)}</span>
              </div>

              {preview.missingAccounts.length > 0 && (
                <section className="csv-section" aria-label={ui("账户映射", "Account mapping")}>
                  <h4>{ui("缺失或未匹配账户映射", "Map missing accounts")}</h4>
                  <p className="muted" style={{ margin: "0 0 8px", fontSize: 12 }}>
                    {ui("找不到同名已有账户时，可选择自动新建该账户，或映射到任意已有账户。", "Create a new account or map to an existing one.")}
                  </p>
                  <div className="csv-mapping-list">
                    {preview.missingAccounts.map((rawName) => {
                      const choice = mappings[rawName] ?? { mode: "map", targetName: defaultAccount };
                      const label = rawName || ui("（文件未填写账户）", "(Blank account)");
                      return (
                        <div className="csv-mapping-row" key={rawName || "__blank__"}>
                          <span className="csv-mapping-source">{label}</span>
                          <select
                            className="select"
                            aria-label={`${label} 映射方式`}
                            value={choice.mode === "create" ? "__create__" : choice.targetName}
                            disabled={busy}
                            onChange={(e) => {
                              const val = e.target.value;
                              setMappings((prev) => ({
                                ...prev,
                                [rawName]: val === "__create__"
                                  ? { mode: "create", targetName: rawName || "导入" }
                                  : { mode: "map", targetName: val },
                              }));
                            }}
                          >
                            {rawName && <option value="__create__">{ui(`自动新建账户「${rawName}」`, `Create account "${rawName}"`)}</option>}
                            {availableAccounts.map((acc) => (
                              <option key={acc} value={acc}>{ui(`映射到：${acc}`, `Map to: ${acc}`)}</option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {preview.validRows.length > 0 && (
                <section className="csv-section" aria-label={ui("待导入流水预览", "Transactions preview")}>
                  <div className="csv-section-head">
                    <h4>{ui(`待导入记录（已选 ${selectedKeys.size} / ${preview.validRows.length}）`, `Preview (${selectedKeys.size} / ${preview.validRows.length} selected)`)}</h4>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setSelectedKeys(new Set(preview.validRows.filter((r) => !r.duplicate && !r.reviewWarning).map((r) => r.rowKey)))}>
                        {ui("仅选确定且非重复", "Confirmed non-duplicates")}
                      </button>
                      <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setSelectedKeys(new Set(preview.validRows.map((r) => r.rowKey)))}>
                        {ui("全选", "All")}
                      </button>
                      <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setSelectedKeys(new Set())}>
                        {ui("全不选", "None")}
                      </button>
                    </div>
                  </div>
                  <div className="csv-table-wrap">
                    <table className="csv-table">
                      <thead>
                        <tr>
                          <th>{ui("选", "Sel")}</th>
                          <th>{ui("行", "Line")}</th>
                          <th>{ui("日期", "Date")}</th>
                          <th>{ui("类型", "Type")}</th>
                          <th>{ui("金额", "Amount")}</th>
                          <th>{ui("分类", "Category")}</th>
                          <th>{ui("账户", "Account")}</th>
                          <th>{ui("备注", "Note")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.validRows.map((row) => {
                          const mappedAccount = row.accountStatus === "matched"
                            ? row.input.账户
                            : (mappings[row.rawAccount]?.targetName || defaultAccount);
                          return (
                            <tr key={row.rowKey} className={row.duplicate ? "is-duplicate" : ""}>
                              <td>
                                <input
                                  type="checkbox"
                                  aria-label={`选择第 ${row.lineNumber} 行`}
                                  checked={selectedKeys.has(row.rowKey)}
                                  disabled={busy}
                                  onChange={() => toggleRow(row.rowKey)}
                                />
                              </td>
                              <td>{row.lineNumber}</td>
                              <td>{row.input.日期}</td>
                              <td>{row.input.类型}</td>
                              <td>{money(row.input.金额)}</td>
                              <td>{row.input.分类}</td>
                              <td>{mappedAccount}</td>
                              <td>
                                {row.input.备注}
                                {row.duplicate && <span className="tag tag-overdue" style={{ marginLeft: 6 }}>{row.duplicateReason || ui("疑似重复", "Duplicate")}</span>}
                                {row.reviewWarning && <span className="tag tag-overdue" style={{ marginLeft: 6 }}>{row.reviewWarning}</span>}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {preview.issues.length > 0 && (
                <section className="csv-section" aria-label={ui("逐行问题清单", "Row issues")}>
                  <h4>{ui(`逐行问题与跳过清单（${preview.issues.length} 条）`, `Issues & skipped rows (${preview.issues.length})`)}</h4>
                  <ul className="csv-issue-list">
                    {preview.issues.map((issue, idx) => (
                      <li key={`${issue.lineNumber}-${idx}`}>
                        <span className={"tag " + (issue.kind === "error" ? "tag-overdue" : "tag-soft")}>
                          {ui(`第 ${issue.lineNumber} 行`, `Line ${issue.lineNumber}`)}
                        </span>{" "}
                        {issue.reason}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}

          {tab === "batches" && (
            <section className="csv-section" aria-label={ui("CSV 导入批次列表", "CSV import batches")}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
                <input
                  className="input"
                  aria-label={ui("筛选导入批次", "Filter import batches")}
                  placeholder={ui("按账单文件名或批次 ID 搜索…", "Search batch file name or ID…")}
                  value={batchQuery}
                  onChange={(e) => setBatchQuery(e.target.value)}
                  style={{ flex: 1, minWidth: 180 }}
                />
                <span className="muted" style={{ fontSize: 12 }}>
                  {ui(`已加载 ${batches.length} / 共 ${Math.max(batchTotal, batches.length)} 批`, `Showing ${batches.length} / ${Math.max(batchTotal, batches.length)}`)}
                </span>
              </div>
              {loadingBatches && !batches.length && <p className="muted">{ui("正在读取导入批次…", "Loading batches…")}</p>}
              {!loadingBatches && !batches.length && (
                <p className="muted">{ui("暂无匹配的账单 CSV 导入记录。", "No matching CSV import batches.")}</p>
              )}
              {batches.map((batch) => (
                <div className="item csv-batch-item" key={batch.id}>
                  <div className="item-main">
                    <div className="item-title">{batch.sourceName}</div>
                    <div className="item-sub">
                      <span className={"tag " + (batch.status === "undone" ? "tag-soft" : "tag-income")}>
                        {batch.status === "undone" ? ui("已撤销", "Undone") : ui("已导入", "Active")}
                      </span>
                      <span>{ui(`共 ${batch.records.length} 条`, `${batch.records.length} rows`)}</span>
                      <span>{new Date(batch.createdAt).toLocaleString("zh-CN")}</span>
                    </div>
                  </div>
                  {batch.status === "active" && (
                    <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => startUndo(batch)}>
                      {ui("撤销此批", "Undo batch")}
                    </button>
                  )}
                </div>
              ))}
              {batches.length < batchTotal && (
                <div style={{ display: "flex", justifyContent: "center", marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-soft"
                    disabled={loadingBatches || busy}
                    onClick={() => void loadBatches({ append: true })}
                  >
                    {loadingBatches ? ui("加载中…", "Loading…") : ui(`加载更多批次（剩余 ${batchTotal - batches.length} 批）`, `Load more (${batchTotal - batches.length} left)`)}
                  </button>
                </div>
              )}

              {undoPlan && (
                <div className="csv-undo-confirm" role="alertdialog" aria-label={ui("确认撤销导入批次", "Confirm batch undo")}>
                  <h4>{ui(`撤销「${undoPlan.batch.sourceName}」`, `Undo "${undoPlan.batch.sourceName}"`)}</h4>
                  <p>
                    {ui(
                      `未改动原记录 ${undoPlan.unchanged.length} 条；已被编辑 ${undoPlan.modified.length} 条；此前已删 ${undoPlan.alreadyDeleted.length} 条。撤销只影响本批记录，不会误删其他流水。`,
                      `Unchanged: ${undoPlan.unchanged.length}; Edited: ${undoPlan.modified.length}; Already deleted: ${undoPlan.alreadyDeleted.length}.`,
                    )}
                  </p>
                  {undoPlan.modified.length > 0 && (
                    <div className="csv-modified-list">
                      <strong>{ui("以下记录导入后已被编辑，默认保留（勾选以一并撤销）：", "Edited after import (kept by default; check to also delete):")}</strong>
                      {undoPlan.modified.map(({ original, current }) => (
                        <label key={current.id} className="csv-modified-row">
                          <input
                            type="checkbox"
                            checked={alsoDeleteModified.has(current.id)}
                            onChange={(e) => {
                              setAlsoDeleteModified((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(current.id);
                                else next.delete(current.id);
                                return next;
                              });
                            }}
                          />
                          <span>
                            原：{original.日期} {original.类型} {money(original.金额)} {original.分类}/{original.账户} {original.备注}
                            {" → "}现：{current.日期} {current.类型} {money(current.金额)} {current.分类}/{current.账户} {current.备注}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    {undoPlan.modified.length > 0 ? (
                      <>
                        <button type="button" className="btn btn-sm btn-primary" disabled={busy || undoPlan.unchanged.length === 0} onClick={() => void executeUndo(false)}>
                          {ui(`仅撤销未改动（${undoPlan.unchanged.length} 条）`, `Undo unchanged only (${undoPlan.unchanged.length})`)}
                        </button>
                        <button type="button" className="btn btn-sm btn-danger" disabled={busy || !alsoDeleteModified.size} onClick={() => void executeUndo(true)}>
                          {ui(`一并撤销所选已编辑（共 ${undoPlan.unchanged.length + alsoDeleteModified.size} 条）`, `Undo with selected edited (${undoPlan.unchanged.length + alsoDeleteModified.size})`)}
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => void executeUndo(false)}>
                        {ui(`确认撤销 ${undoPlan.unchanged.length} 条记录`, `Confirm undo (${undoPlan.unchanged.length})`)}
                      </button>
                    )}
                    <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setUndoPlan(null)}>
                      {ui("取消", "Cancel")}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {error && <p role="alert" className="agent-picker-error">{error}</p>}
          {status && <p role="status">{status}</p>}
        </div>

        <footer className="csv-dialog-footer">
          {tab === "preview" && preview && (
            <button type="button" className="btn btn-primary" disabled={busy || !resolved.txns.length} onClick={() => void confirmImport()}>
              {busy ? ui("正在写入…", "Importing…") : ui(`确认导入 ${resolved.txns.length} 条流水`, `Import ${resolved.txns.length} transactions`)}
            </button>
          )}
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            {tab === "preview" ? ui("取消（不写入）", "Cancel") : ui("关闭", "Close")}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
