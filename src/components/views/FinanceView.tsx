import { useLocale } from "../../lib/locale";
import { memo, useMemo, useState } from "react";
import { AppState, Txn, TxnKind, TxnInput, AccountInput, todayStr, monthStr, money, EXP_CATS, INC_CATS } from "../../lib/types";
import { budgetUsage, transactionAccounts } from "../../lib/finance";
import { Icon } from "../../lib/icons";
import * as dbModule from "../../lib/db";
import { Tag, Empty, Donut } from "../ui";
import { exportCsv } from "../../lib/export";
import { decodeCsvBytes, previewCsvBill, type CsvImportPreview } from "../../lib/import";
import { CsvImportDialog } from "../CsvImportDialog";
import { DeleteConfirmDialog } from "../RecordDetailModal";

const FinanceDonut = memo(Donut);
const TransactionRows = memo(function TransactionRows({ list, onRequestDelete }: { list: Txn[]; onRequestDelete: (txn: Txn) => void }) {
  return <>{list.map((x) => {
    const isExp = x.类型 === "支出";
    return <div className="item" key={x.id}>
      <div className="item-main">
        <div className="item-title">{x.备注 || x.分类}</div>
        <div className="item-sub"><Tag cls={isExp ? "tag-expense" : "tag-income"}>{x.类型}</Tag><Tag cls="tag-soft">{x.分类}</Tag><Tag cls="tag-soft">{x.账户}</Tag>{x.日期}</div>
      </div>
      <div style={{ fontWeight: 700, color: isExp ? "var(--expense)" : "var(--income)", whiteSpace: "nowrap" }}>{isExp ? "-" : "+"}{money(x.金额)}</div>
      <button className="icon-btn danger" aria-label={`删除流水 ${x.备注 || x.分类}`} onClick={() => onRequestDelete(x)}><Icon name="trash" size={20} /></button>
    </div>;
  })}</>;
});

export function FinanceView(props: {
  state: AppState; qType: TxnKind; setQType: (t: TxnKind) => void; txnCat: string; setTxnCat: (c: string) => void;
  createRecord: (k: "txn", obj: TxnInput) => Promise<string>; removeRecord: (k: "txn", id: string) => void;
  createAccount: (a: AccountInput) => Promise<void>; updateAccount: (id: string, patch: object) => void; removeAccount: (id: string) => void;
  setBudget?: (v: number) => void | Promise<void>;
  commitCsvImport?: (txns: TxnInput[], newAccounts: AccountInput[], sourceName: string) => Promise<unknown>;
  undoCsvImportBatch?: (batchId: string, deleteTxnIds: string[], confirmedSnapshots?: Txn[], expected?: { expectedAbsentIds?: string[]; expectedModifiedSnapshots?: Txn[] }) => Promise<void>;
  showToast?: (m: string) => void;
}) {
  const { t: ui } = useLocale();
  const { state, qType, setQType, txnCat, setTxnCat, createRecord, removeRecord, createAccount, updateAccount, removeAccount, setBudget } = props;
  const [csvDialog, setCsvDialog] = useState<{ preview: CsvImportPreview | null; tab: "preview" | "batches" } | null>(null);
  let loadFreshTxns: (() => Promise<Txn[]>) | undefined;
  try {
    const loader = (dbModule as unknown as { loadAllFromDb?: () => Promise<AppState> }).loadAllFromDb;
    if (typeof loader === "function") loadFreshTxns = async () => (await loader()).txn;
  } catch {
    loadFreshTxns = undefined;
  }
  const [pendingDeleteAcc, setPendingDeleteAcc] = useState<{ id: string; name: string } | null>(null);
  const [pendingDeleteTxn, setPendingDeleteTxn] = useState<Txn | null>(null);
  const [budgetModal, setBudgetModal] = useState<string | null>(null);
  const [amt, setAmt] = useState("");
  const [chosenCategory, setCat] = useState("");
  const [chosenAccount, setAcct] = useState("");
  const [date, setDate] = useState(todayStr());
  const [note, setNote] = useState("");
  const [showAddAcc, setShowAddAcc] = useState(false);
  const [newAccName, setNewAccName] = useState("");
  const [newAccType, setNewAccType] = useState("现金");
  const [newAccBal, setNewAccBal] = useState("");
  const cats = qType === "收入" ? INC_CATS : EXP_CATS;
  const accountNames = transactionAccounts(state.accounts);
  const cat = cats.includes(chosenCategory) ? chosenCategory : cats[0];
  const acct = accountNames.includes(chosenAccount) ? chosenAccount : accountNames[0] ?? "";

  const month = monthStr();
  const { mTxns, inc, exp, catMap, catKeys } = useMemo(() => {
    const mTxns = state.txn.filter((x) => (x.日期 || "").slice(0, 7) === month);
    const inc = mTxns.filter((x) => x.类型 === "收入").reduce((s, x) => s + (+x.金额 || 0), 0);
    const exp = mTxns.filter((x) => x.类型 === "支出").reduce((s, x) => s + (+x.金额 || 0), 0);
    const catMap: Record<string, number> = Object.create(null);
    mTxns.forEach((x) => { if (x.类型 === "支出") catMap[x.分类] = (catMap[x.分类] || 0) + (+x.金额 || 0); });
    const catKeys = Object.keys(catMap).sort((a, b) => catMap[b] - catMap[a]);
    return { mTxns, inc, exp, catMap, catKeys };
  }, [state.txn, month]);
  const budget = +state.settings.budget || 0;
  const usage = budgetUsage(exp, budget);
  const pct = usage.percent;

  const list = useMemo(() => {
    let list = mTxns.slice();
    if (txnCat !== "全部") list = list.filter((x) => x.分类 === txnCat);
    list.sort((a, b) => b.日期.localeCompare(a.日期));
    return list;
  }, [mTxns, txnCat]);

  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (saving) return;
    const v = parseFloat(amt);
    if (!Number.isFinite(v) || v <= 0) { alert("请输入金额"); return; }
    if (!acct || !date) { alert("请选择账户和日期"); return; }
    setSaving(true);
    try {
      await createRecord("txn", { 类型: qType, 金额: v, 分类: cat, 账户: acct, 日期: date, 备注: note.trim() });
      setAmt(""); setNote("");
    } catch { /* useAppState displays the persistence error; keep the form. */ }
    finally { setSaving(false); }
  };

  return (
    <>
      <div className="card">
        <div className="card-h"><h2><Icon name="wallet" size={20} />{ui("快速记账", "Quick transaction")}</h2></div>
        <div className="quick-form">
          <div className="seg">
            <button className={qType === "支出" ? "on expense" : ""} onClick={() => { setQType("支出"); setCat(EXP_CATS[0]); }}>{ui("支出", "Expense")}</button>
            <button className={qType === "收入" ? "on income" : ""} onClick={() => { setQType("收入"); setCat(INC_CATS[0]); }}>{ui("收入", "Income")}</button>
          </div>
          <input className="input amount" type="number" inputMode="decimal" placeholder={ui("金额 ¥", "Amount ¥")} value={amt} onChange={(e) => setAmt(e.target.value)} />
          <select className="select" style={{ minWidth: 118 }} aria-label={ui("分类", "Category")} value={cat} onChange={(e) => setCat(e.target.value)}>
            {cats.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select className="select" style={{ minWidth: 146 }} aria-label={ui("账户", "Account")} value={acct} onChange={(e) => setAcct(e.target.value)}>
            {accountNames.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <input className="input" type="date" style={{ width: 152 }} value={date} onChange={(e) => setDate(e.target.value)} />
          <input className="input" placeholder={ui("备注（可选）", "Note (optional)")} style={{ flex: 1, minWidth: 120 }} value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn btn-primary" disabled={saving} onClick={submit}>{ui("记账", "Save transaction")}</button>
        </div>
      </div>

      <div className="card">
        <div className="card-h">
          <h2><Icon name="wallet" size={20} />{ui("账户", "Accounts")}</h2>
          <button className="btn btn-sm btn-ghost" onClick={() => setShowAddAcc((v) => !v)}><Icon name="plus" size={16} />{ui("账户", "Accounts")}</button>
        </div>
        <div className="account-grid">
          {state.accounts.map((a) => (
            <div className="account-card" key={a.id}>
              <div className="name">{a.name}</div>
              <div className="type">{a.type}</div>
              <div className="bal" style={{ color: a.balance < 0 ? "var(--expense)" : "var(--income)" }}>{money(a.balance)}</div>
              <div style={{ display: "flex", gap: 4, marginTop: 8 }}>
                <button className="btn btn-sm btn-soft" onClick={() => {
                  const value = prompt("调整「" + a.name + "」余额：", String(a.balance));
                  if (value === null) return;
                  const balance = Number(value);
                  if (!value.trim() || !Number.isFinite(balance)) { alert("请输入有效余额"); return; }
                  updateAccount(a.id, { balance });
                }}>{ui("改余额", "Edit balance")}</button>
                <button className="icon-btn danger" aria-label={`删除账户 ${a.name}`} onClick={() => setPendingDeleteAcc({ id: a.id, name: a.name })}><Icon name="trash" size={16} /></button>
              </div>
            </div>
          ))}
        </div>
        {showAddAcc && (
          <div className="quick-form" style={{ marginTop: 12 }}>
            <input className="input" style={{ width: 130 }} placeholder={ui("账户名", "Account name")} value={newAccName} onChange={(e) => setNewAccName(e.target.value)} />
            <select className="select" style={{ width: 110 }} value={newAccType} onChange={(e) => setNewAccType(e.target.value)}>
              {["现金", "借记卡", "信用卡", "电子钱包", "投资"].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <input className="input" style={{ width: 120 }} type="number" placeholder={ui("初始余额", "Opening balance")} value={newAccBal} onChange={(e) => setNewAccBal(e.target.value)} />
            <button className="btn btn-primary" onClick={async () => {
              const name = newAccName.trim();
              if (!name) { alert("请输入账户名"); return; }
              const balance = Number(newAccBal);
              if (!Number.isFinite(balance)) { alert("请输入有效余额"); return; }
              try { await createAccount({ name, type: newAccType, balance, archived: false });
              setNewAccName(""); setNewAccBal(""); setShowAddAcc(false);
              } catch { /* Keep inputs on failure. */ }
            }}>{ui("添加", "Add")}</button>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-h"><h2><Icon name="wallet" size={20} />{ui("本月概览", "Monthly overview")}</h2></div>
        <div className="stat-grid">
          <div className="stat"><div className="stat-label">{ui("本月收入", "Monthly income")}</div><div className="stat-value income">{money(inc)}</div></div>
          <div className="stat"><div className="stat-label">{ui("本月支出", "Monthly expenses")}</div><div className="stat-value expense">{money(exp)}</div></div>
          <div className="stat"><div className="stat-label">{ui("本月结余", "Monthly balance")}</div><div className="stat-value">{money(inc - exp)}</div></div>
        </div>
      </div>

      <div className="section-grid">
        <div className="card">
          <div className="card-h"><h2><Icon name="wallet" size={20} />{ui("分类占比", "Spending by category")}</h2></div>
          {catKeys.length === 0 ? <Empty icon="wallet" text={ui("本月还没有支出记录", "No expenses this month")} /> : <FinanceDonut cats={catKeys} catMap={catMap} total={exp} />}
        </div>
        <div className="card">
          <div className="card-h">
            <h2><Icon name="wallet" size={20} />{ui("月度预算", "Monthly budget")}</h2>
            {setBudget && (
              <button type="button" className="btn btn-sm btn-soft" onClick={() => setBudgetModal(String(budget || ""))}>
                <Icon name="edit" size={14} />{ui("设置预算", "Edit budget")}
              </button>
            )}
          </div>
          <div className={"stat-value" + (pct >= 80 ? " expense" : "")} style={{ fontSize: 26 }}>{money(exp)} <span style={{ fontSize: 13, color: "var(--text-2)" }}>/ {money(budget)}</span></div>
          <div style={{ fontSize: 13, color: "var(--text-2)", marginTop: 6 }}>{ui("已使用", "Used")} {pct}%{usage.label && ` · ${usage.label}`}</div>
          <div className="budget-bar"><i className={usage.label === "已超支" ? "over" : ""} style={{ width: usage.width + "%" }} /></div>
        </div>
      </div>

      <div className="card">
        <div className="card-h">
          <h2><Icon name="wallet" size={20} />{ui("流水明细", "Transactions")}</h2>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm btn-soft" onClick={() => document.getElementById("financeCsvImportFile")?.click()}>
              <Icon name="upload" size={15} />{ui("导入 CSV", "Import CSV")}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { exportCsv(state.txn, "记账流水-" + todayStr() + ".csv"); props.showToast?.("已导出 CSV"); }}>
              <Icon name="download" size={15} />{ui("导出 CSV", "Export CSV")}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setCsvDialog({ preview: null, tab: "batches" })}>
              {ui("导入批次", "Batches")}
            </button>
            <input id="financeCsvImportFile" type="file" accept=".csv,.txt" style={{ display: "none" }} onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                const text = typeof f.arrayBuffer === "function"
                  ? decodeCsvBytes(new Uint8Array(await f.arrayBuffer()))
                  : await f.text();
                setCsvDialog({ preview: previewCsvBill(text, state.txn, state.accounts, f.name || "账单.csv"), tab: "preview" });
              } catch (err) {
                props.showToast?.("CSV 解析失败：" + String(err));
              }
            }} />
            <select className="select" style={{ width: 130, minHeight: 36, fontSize: 13 }} value={txnCat} onChange={(e) => setTxnCat(e.target.value)}>
              {["全部", ...EXP_CATS, ...INC_CATS].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>
        {list.length === 0 ? <Empty icon="wallet" text={ui("本月还没有流水", "No transactions this month")} /> : (
          <div className="list">
            <TransactionRows list={list} onRequestDelete={setPendingDeleteTxn} />
          </div>
        )}
      </div>
      {pendingDeleteAcc && (
        <DeleteConfirmDialog
          title={ui("删除账户？", "Delete account?")}
          description={`账户「${pendingDeleteAcc.name}」将被删除，历史流水记录仍会保留。`}
          onConfirm={() => { removeAccount(pendingDeleteAcc.id); setPendingDeleteAcc(null); }}
          onClose={() => setPendingDeleteAcc(null)}
        />
      )}
      {pendingDeleteTxn && (
        <DeleteConfirmDialog
          title={ui("删除这条流水？", "Delete transaction?")}
          description={`「${pendingDeleteTxn.备注 || pendingDeleteTxn.分类}」(${pendingDeleteTxn.类型 === "支出" ? "-" : "+"}${money(pendingDeleteTxn.金额)}) 将被移出流水明细（可在提示条撤销）。`}
          onConfirm={() => { removeRecord("txn", pendingDeleteTxn.id); setPendingDeleteTxn(null); }}
          onClose={() => setPendingDeleteTxn(null)}
        />
      )}
      {budgetModal !== null && setBudget && (
        <div className="modal-mask centered-confirm-mask show" onClick={e => { if (e.target === e.currentTarget) setBudgetModal(null); }}>
          <div className="modal centered-confirm-dialog" role="dialog" aria-modal="true" aria-label={ui("设置月度预算", "Set monthly budget")}>
            <h3>{ui("设置月度预算", "Set monthly budget")}</h3>
            <p className="centered-confirm-desc">{ui("输入本月的目标支出上限（元），用于预算进度条与超支提醒。", "Enter your monthly spending limit.")}</p>
            <form onSubmit={e => {
              e.preventDefault();
              const next = Number(budgetModal);
              if (!Number.isFinite(next) || next < 0) { props.showToast?.("请输入有效的非负预算金额"); return; }
              void Promise.resolve(setBudget(next)).then(() => {
                props.showToast?.(`已更新月度预算为 ${money(next)}`);
                setBudgetModal(null);
              });
            }}>
              <input className="input" type="number" min={0} step="100" inputMode="decimal" aria-label={ui("月度预算金额", "Monthly budget amount")}
                placeholder="例如 3000" value={budgetModal} onChange={e => setBudgetModal(e.target.value)} autoFocus style={{ marginBottom: 16, textAlign: "center" }} />
              <div className="centered-confirm-actions">
                <button type="button" className="btn btn-soft" onClick={() => setBudgetModal(null)}>{ui("取消", "Cancel")}</button>
                <button type="submit" className="btn btn-primary">{ui("保存预算", "Save")}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {csvDialog && (
        <CsvImportDialog
          preview={csvDialog.preview}
          initialTab={csvDialog.tab}
          accounts={state.accounts}
          txns={state.txn}
          loadTxns={loadFreshTxns}
          onCommit={async (txns, newAccounts, sourceName) => {
            if (props.commitCsvImport) {
              await props.commitCsvImport(txns, newAccounts, sourceName);
              props.showToast?.(ui(`已导入 ${txns.length} 条流水`, `Imported ${txns.length} transactions`));
            } else {
              for (const acc of newAccounts) await createAccount(acc);
              for (const t of txns) await createRecord("txn", t);
            }
          }}
          onUndoBatch={async (batchId, deleteIds, confirmedSnapshots, expected) => {
            if (!props.undoCsvImportBatch) throw Error(ui("当前视图不支持撤销导入批次", "Batch undo is unavailable in this view"));
            await props.undoCsvImportBatch(batchId, deleteIds, confirmedSnapshots, expected);
            props.showToast?.(ui(`已撤销导入批次（移除 ${deleteIds.length} 条）`, `Undid import batch (${deleteIds.length} removed)`));
          }}
          onClose={() => setCsvDialog(null)}
        />
      )}
    </>
  );
}
