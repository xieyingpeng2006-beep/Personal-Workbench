import { useLocale } from "../lib/locale";
import { Icon } from "../lib/icons";
import { budgetUsage } from "../lib/finance";
import { Priority, TodoItem, money } from "../lib/types";

export function Checkbox({ done, onClick }: { done: boolean; onClick: () => void }) {
  return (
    <button className={"checkbox" + (done ? " done" : "")} onClick={onClick}>
      <Icon name="check" size={14} />
    </button>
  );
}

export function Tag({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={"tag " + cls}>{children}</span>;
}

export function prioTag(p: Priority) {
  if (!p || p === "P2") return null;
  const m: Record<string, string> = { P0: "tag-p0", P1: "tag-p1", P2: "tag-p2", P3: "tag-p3" };
  return <Tag cls={m[p] || "tag-soft"}>{p}</Tag>;
}

export function Empty({ icon, text, image }: { icon: string; text: string; image?: string }) {
  return (
    <div className="empty">
      {image ? <img src={image} className="empty-img" alt="" /> : <Icon name={icon} size={30} />}
      {text}
    </div>
  );
}

export function byPriority(a: TodoItem, b: TodoItem) {
  const p: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
  return (p[a.优先级] || 2) - (p[b.优先级] || 2);
}

/* ---------- 财务摘要 ---------- */
export function FinanceSummary({ income, expense, budget }: { income: number; expense: number; budget: number }) {
  const { t: ui } = useLocale();
  const usage = budgetUsage(expense, budget);
  return (
    <>
      <div className="stat-grid" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="stat-label">{ui("本月收入", "Monthly income")}</div><div className="stat-value income">{money(income)}</div></div>
        <div className="stat"><div className="stat-label">{ui("本月支出", "Monthly expenses")}</div><div className="stat-value expense">{money(expense)}</div></div>
        <div className="stat"><div className="stat-label">{ui("本月结余", "Monthly balance")}</div><div className="stat-value">{money(income - expense)}</div></div>
      </div>
      <div style={{ fontSize: 13, color: "var(--text-2)", marginBottom: 6 }}>
        {ui("预算", "Budget")} {money(budget)} {ui("· 已用", "· Used")} {usage.percent}%{usage.label && <Tag cls="tag-overdue">{usage.label}</Tag>}
      </div>
      <div className="budget-bar"><i className={usage.label === "已超支" ? "over" : ""} style={{ width: usage.width + "%" }} /></div>
    </>
  );
}

/* ---------- 环形图 ---------- */
const DONUT_COLORS = ["#4F46E5", "#7C7FF7", "#10B981", "#F59E0B", "#EF4444", "#EC4899", "#06B6D4", "#8B5CF6", "#84CC16", "#F97316", "#64748B", "#14B8A6"];
export function Donut({ cats, catMap, total }: { cats: string[]; catMap: Record<string, number>; total: number }) {
  const { t: ui } = useLocale();
  const R = 42, C = Math.PI * 2, cx = 60, cy = 60;
  let angle = -Math.PI / 2;
  const segs: React.ReactNode[] = [];
  cats.forEach((c, i) => {
    const frac = total > 0 ? catMap[c] / total : 0;
    const a2 = angle + frac * C;
    const large = frac > 0.5 ? 1 : 0;
    const x1 = cx + R * Math.cos(angle), y1 = cy + R * Math.sin(angle);
    const x2 = cx + R * Math.cos(a2), y2 = cy + R * Math.sin(a2);
    segs.push(<path key={c} d={`M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${R} ${R} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`} fill={DONUT_COLORS[i % DONUT_COLORS.length]} />);
    angle = a2;
  });
  return (
    <div className="donut-wrap">
      <svg width="120" height="120" viewBox="0 0 120 120" style={{ flex: "none" }}>
        <circle cx="60" cy="60" r="42" fill="none" stroke="#ECECF0" strokeWidth="16" />
        {segs}
        <text x="60" y="57" textAnchor="middle" fontSize="11" fill="#6E6E73">{ui("支出", "Expense")}</text>
        <text x="60" y="72" textAnchor="middle" fontSize="12" fontWeight="700" fill="#1C1C1E">{money(total)}</text>
      </svg>
      <div className="legend">
        {cats.map((c, i) => (
          <div className="legend-row" key={c}>
            <span className="legend-dot" style={{ background: DONUT_COLORS[i % DONUT_COLORS.length] }} />
            <span className="lbl">{c}</span>
            <span className="val">{money(catMap[c])}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
