import type { AppState, ScheduleEvent, Txn } from "./types";

function download(filename: string, content: string, mime: string): void {
  const blob = new Blob(["\ufeff" + content], { type: mime }); // BOM 便于 Excel 识别 UTF-8
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

const escCsv = (v: string | number) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/* 记账 → CSV */
export function exportCsv(txns: Txn[], filename: string): void {
  const rows: string[][] = [["类型", "金额", "分类", "账户", "日期", "备注"]];
  for (const t of txns) rows.push([t.类型, String(t.金额), t.分类, t.账户, t.日期, t.备注]);
  download(filename, rows.map((r) => r.map(escCsv).join(",")).join("\r\n"), "text/csv");
}

/* 日程 → iCal */
function icalTime(d: string, t: string): string {
  const [y, m, day] = d.split("-");
  const [hh, mm] = (t || "00:00").split(":");
  return `${y}${m}${day}T${hh}${mm}00`;
}
export function exportIcal(events: ScheduleEvent[], filename: string): void {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//个人工作台//CN", "CALSCALE:GREGORIAN"];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", `SUMMARY:${e.标题}`, `DTSTART:${icalTime(e.日期, e.开始时间)}`);
    if (e.结束时间) lines.push(`DTEND:${icalTime(e.日期, e.结束时间)}`);
    if (e.地点) lines.push(`LOCATION:${e.地点}`);
    if (e.备注) lines.push(`DESCRIPTION:${e.备注}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  download(filename, lines.join("\r\n"), "text/calendar");
}

/* 全量 → Markdown */
export function exportMarkdown(state: AppState, filename: string): void {
  const L: string[] = ["# 个人工作台数据导出", `> 导出时间：${new Date().toLocaleString("zh-CN")}`, "", "## 日程"];
  state.schedule.forEach((e) => L.push(`- ${e.日期} ${e.开始时间 || ""} ${e.标题}${e.地点 ? " @" + e.地点 : ""}${e.备注 ? " · " + e.备注 : ""}`));
  L.push("", "## 待办");
  state.todo.forEach((x) => L.push(`- [${x.状态 === "已完成" ? "x" : " "}] ${x.标题}（${x.优先级}${x.截止日期 ? "，截止" + x.截止日期 : ""}）`));
  L.push("", "## 资金流水");
  state.txn.forEach((t) => L.push(`- ${t.日期} ${t.类型 === "收入" ? "+" : "-"}¥${t.金额} ${t.分类}${t.备注 ? " · " + t.备注 : ""}`));
  L.push("", "## 账户");
  state.accounts.forEach((a) => L.push(`- ${a.name}（${a.type}）：¥${a.balance}`));
  download(filename, L.join("\n"), "text/markdown");
}

/* schema.org JSON-LD */
export function exportJsonLd(state: AppState, filename: string): void {
  const events = state.schedule.map((e) => ({
    "@type": "Event",
    name: e.标题,
    startDate: `${e.日期}T${e.开始时间 || "00:00"}:00`,
    endDate: e.结束时间 ? `${e.日期}T${e.结束时间}:00` : undefined,
    location: e.地点 ? { "@type": "Place", name: e.地点 } : undefined,
  }));
  const payments = state.txn.map((t) => ({
    "@type": t.类型 === "支出" ? "Payment" : "ReceiveAction",
    name: t.备注 || t.分类,
    amount: { "@type": "MonetaryAmount", value: String(t.金额), currency: "CNY" },
    paymentDate: t.日期,
  }));
  const doc = { "@context": "https://schema.org", events, payments };
  download(filename, JSON.stringify(doc, null, 2), "application/ld+json");
}
