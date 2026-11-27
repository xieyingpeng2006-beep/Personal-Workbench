import { useLocale } from "../../lib/locale";
import { memo, useMemo, useState } from "react";
import { AppState, Txn, TxnKind, TxnInput, AccountInput, todayStr, monthStr, money, EXP_CATS, INC_CATS } from "../../lib/types";
import { budgetUsage, transactionAccounts } from "../../lib/finance";
import { Icon } from "../../lib/icons";
import { Tag, Empty, Donut } from "../ui";

const FinanceDonut = memo(Donut);
const TransactionRows = memo(function TransactionRows({ list, removeRecord }: { list: Txn[]; removeRecord: (k: "txn", id: string) => void }) {
  return <>{list.map((x) => {
    const isExp = x.类型 === "支出";
    return <div className="item" key={x.id}>
      <div className="item-main">
        <div className="item-title">{x.备注 || x.分类}</div>
        <div className="item-sub"><Tag cls={isExp ? "tag-expense" : "tag-income"}>{x.类型}</Tag><Tag cls="tag-soft">{x.分类}</Tag><Tag cls="tag-soft">{x.账户}</Tag>{x.日期}</div>
      </div>
      <div style={{ fontWeight: 700, color: isExp ? "var(--expense)" : "var(--income)", whiteSpace: "nowrap" }}>{isExp ? "-" : "+"}{money(x.金额)}</div>
      <button className="icon-btn danger" onClick={() => removeRecord("txn", x.id)}><Icon name="trash" size={20} /></button>
    </div>;
  })}</>;
});

export function FinanceView(props: {
  state: AppState; qType: TxnKind; setQType: (t: TxnKind) => void; txnCat: string; setTxnCat: (c: string) => void;
  createRecord: (k: "txn", obj: TxnInput) => Promise<string>; removeRecord: (k: "txn", id: string) => void;
  createAccount: (a: AccountInput) => Promise<void>; updateAccount: (id: string, patch: object) => void; removeAccount: (id: string) => void;
}) {
  const { t: ui } = useLocale();
  const { state, qType, setQType, txnCat, setTxnCat, createRecord, removeRecord, createAccount, updateAccount, removeAccount } = props;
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
          <select className="select" style={{ width: 120 }} value={cat} onChange={(e) => setCat(e.target.value)}>
            {cats.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select className="select" style={{ width: 110 }} value={acct} onChange={(e) => setAcct(e.target.value)}>
            {accountNames.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <input className="input" type="date" style={{ width: 150 }} value={date} onChange={(e) => setDate(e.target.value)} />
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
                <button className="icon-btn danger" onClick={() => { if (confirm("删除账户「" + a.name + "」？")) removeAccount(a.id); }}><Icon name="trash" size={16} /></button>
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
          <div className="card-h"><h2><Icon name="wallet" size={20} />{ui("月度预算", "Monthly budget")}</h2></div>
          <div className={"stat-value" + (pct >= 80 ? " expense" : "")} style={{ fontSize: 26 }}>{money(exp)} <span style={{ fontSize: 13, color: "var(--text-2)" }}>/ {money(budget)}</span></div>
          <div style={{ fontSize: 13, color: "var(--text-2)", marginTop: 6 }}>{ui("已使用", "Used")} {pct}%{usage.label && ` · ${usage.label}`}</div>
          <div className="budget-bar"><i className={usage.label === "已超支" ? "over" : ""} style={{ width: usage.width + "%" }} /></div>
        </div>
      </div>

      <div className="card">
        <div className="card-h">
          <h2><Icon name="wallet" size={20} />{ui("流水明细", "Transactions")}</h2>
          <select className="select" style={{ width: 130, minHeight: 36, fontSize: 13 }} value={txnCat} onChange={(e) => setTxnCat(e.target.value)}>
            {["全部", ...EXP_CATS, ...INC_CATS].map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        {list.length === 0 ? <Empty icon="wallet" text={ui("本月还没有流水", "No transactions this month")} /> : (
          <div className="list">
            <TransactionRows list={list} removeRecord={removeRecord} />
          </div>
        )}
      </div>
    </>
  );
}
