import type { TxnInput, ScheduleInput } from "./types";
import { todayStr, fmtDate } from "./types";
import { normalizeDate, finiteAmount, validTime } from "./validation";
import { parseIcal } from "./ical";

/* 简单 CSV 解析（支持引号包裹字段 + 换行） */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuote) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuote = false;
      } else field += c;
    } else if (c === '"') inQuote = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (inQuote) throw Error("CSV 引号未闭合，请检查文件格式");
  row.push(field);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}

function findCol(header: string[], candidates: string[]): number {
  for (const c of candidates) {
    const i = header.findIndex((h) => h.trim().includes(c));
    if (i >= 0) return i;
  }
  return -1;
}

/* 解析支付宝/微信/银行 CSV 账单，映射为交易记录 */
export function importCsvBill(
  text: string,
  createRecord: (k: "txn", obj: TxnInput) => string,
  onResult: (imported: number, error?: string) => void,
): void {
  const rows = parseCsv(text);
  if (rows.length < 2) { onResult(0, "CSV 内容为空或缺少表头"); return; }
  const header = rows[0];
  const colDate = findCol(header, ["交易时间", "记账日期", "日期", "时间"]);
  const colType = findCol(header, ["收/支", "收支", "资金流向", "类型", "交易类型"]);
  const colAmount = findCol(header, ["金额", "交易金额"]);
  const colNote = findCol(header, ["商品", "商品说明", "交易分类", "分类", "摘要", "备注", "交易对方", "对方"]);
  if (colAmount < 0) { onResult(0, "未找到「金额」列，请确认是账单 CSV"); return; }

  let imported = 0;
  let skipped = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length === 0) continue;
    let amount = Number(String(r[colAmount] ?? "").replace(/[¥￥,\s]/g, ""));
    if (!Number.isFinite(amount)) throw Error(`第 ${i + 1} 行金额无效`);
    if (!amount) { skipped++; continue; }
    let kind: "支出" | "收入" | null = null;
    if (colType >= 0) {
      const t = String(r[colType] ?? "").trim();
      if (/退款|冲正|撤销/.test(t)) { skipped++; continue; }
      if (t.includes("收入") || t === "收") kind = "收入";
      else if (t.includes("支出") || t === "支") kind = "支出";
    } else {
      // 无类型列：金额为正 → 收入，负 → 支出（部分银行 CSV）
      kind = amount > 0 ? "收入" : "支出";
      amount = Math.abs(amount);
    }
    if (!kind) { skipped++; continue; }
    amount = Math.abs(amount);
    const rawDate = colDate >= 0 ? String(r[colDate] ?? "").trim() : "";
    const date = normalizeDate(rawDate ? rawDate.match(/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/)?.[0] || rawDate : todayStr());
    const note = colNote >= 0 ? String(r[colNote] ?? "").trim() : "";
    createRecord("txn", { 类型: kind, 金额: amount, 分类: (note || (kind === "收入" ? "其他" : "其他")).slice(0, 10), 账户: "导入", 日期: date.slice(0, 10), 备注: note });
    imported++;
  }
  onResult(imported, skipped > 0 ? `（跳过 ${skipped} 条不计收支/退款）` : undefined);
}

/* ---------- iCal 导入 ---------- */
export function importIcs(
  text: string,
  createRecord: (k: "schedule", obj: ScheduleInput) => string,
  onResult: (imported: number) => void,
): void {
  const records = parseIcal(text);
  records.forEach(record => createRecord("schedule", record));
  onResult(records.length);
}
/* ---------- JSON-LD 导入（schema.org Event/Payment） ---------- */
export function importJsonLd(
  text: string,
  createRecord: (k: "schedule" | "txn", obj: ScheduleInput | TxnInput) => string,
  onResult: (imported: number) => void,
): void {
  let doc: { events?: { name?: string; startDate?: string; location?: { name?: string } }[]; payments?: { "@type"?: string; name?: string; amount?: { value?: string | number }; paymentDate?: string }[] };
  try { doc = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw Error("JSON 文件格式无效"); }
  if (!doc || typeof doc !== "object" || (doc.events !== undefined && !Array.isArray(doc.events)) || (doc.payments !== undefined && !Array.isArray(doc.payments))) throw Error("JSON-LD 数据格式无效");
  let imported = 0;
  for (const e of doc.events || []) {
    if (!e.name) continue;
    const [datePart, timePart = ""] = (e.startDate || "").split("T");
    let date = normalizeDate(datePart || todayStr()), time = timePart.slice(0, 5);
    if (time && !validTime(time)) throw Error("日程时间无效");
    if (timePart && /(?:Z|[+-]\d{2}:\d{2})$/.test(timePart)) {
      const local = new Date(e.startDate!);
      if (!Number.isFinite(local.getTime())) throw Error("日程时区或时间无效");
      date = fmtDate(local); time = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
    }
    createRecord("schedule", { 标题: e.name, 日期: date, 开始时间: time, 结束时间: "", 全天: !time, 地点: e.location?.name || "", 备注: "", remind: false });
    imported++;
  }
  for (const p of doc.payments || []) {
    const kind = p["@type"] === "ReceiveAction" ? "收入" : "支出";
    const amt = finiteAmount(p.amount?.value);
    createRecord("txn", { 类型: kind, 金额: amt, 分类: (p.name || "其他").slice(0, 10), 账户: "导入", 日期: normalizeDate((p.paymentDate || "").split("T")[0] || todayStr()), 备注: p.name || "" });
    imported++;
  }
  onResult(imported);
}
