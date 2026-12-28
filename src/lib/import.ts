import type { Account, ScheduleInput, Txn, TxnInput, TxnKind } from "./types";
import { fmtDate, todayStr } from "./types";
import { finiteAmount, normalizeDate, validTime } from "./validation";
import { parseIcal } from "./ical";

export const HOURCHORD_CSV_HEADERS = ["类型", "金额", "分类", "账户", "日期", "备注"] as const;

export interface ParsedCsvRow {
  lineNumber: number;
  cells: string[];
}

export interface CsvImportIssue {
  lineNumber: number;
  kind: "error" | "skipped";
  reason: string;
  raw?: string;
}

export type CsvBillStatusCategory = "success" | "partial_refund" | "pending";

export interface CsvPreviewRow {
  rowKey: string;
  lineNumber: number;
  input: TxnInput;
  rawAccount: string;
  accountStatus: "matched" | "missing" | "empty";
  duplicate: boolean;
  duplicateReason?: string;
  statusCategory?: CsvBillStatusCategory;
  reviewWarning?: string;
  selected: boolean;
}

export interface CsvImportPreview {
  sourceName: string;
  format: "hourchord" | "third_party";
  headerLine: number;
  totalDataRows: number;
  validRows: CsvPreviewRow[];
  issues: CsvImportIssue[];
  missingAccounts: string[];
}

/** 智能解码 CSV 字节：优先 BOM（UTF-8 / UTF-16），无 BOM 严格尝试 UTF-8，失败回退 GB18030。 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  if (!bytes.length) return "";
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

/* RFC-4180 CSV 解析：支持 UTF-8 BOM、双引号转义、字段内逗号、字段内换行并记录每行起始物理行号 */
export function parseCsvWithLines(rawText: string): ParsedCsvRow[] {
  const text = rawText.replace(/^\uFEFF/, "");
  const rows: ParsedCsvRow[] = [];
  let row: string[] = [];
  let field = "";
  let inQuote = false;
  let line = 1;
  let rowStartLine = 1;
  let startedRow = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (!startedRow && c !== "\r" && c !== "\n") {
      rowStartLine = line;
      startedRow = true;
    }
    if (inQuote) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuote = false;
        }
      } else {
        if (c === "\r") {
          if (text[i + 1] === "\n") i++;
          field += "\n";
          line++;
        } else if (c === "\n") {
          field += "\n";
          line++;
        } else {
          field += c;
        }
      }
/** 仅在字段起始位响应开引号，避免未引号字段内的 `13" MacBook` 吞掉后续列。 */
    } else if (c === '"' && field.length === 0) {
      inQuote = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((x) => x.trim() !== "")) {
        rows.push({ lineNumber: rowStartLine, cells: row });
      }
      row = [];
      startedRow = false;
      line++;
    } else {
      field += c;
    }
  }
  if (inQuote) throw Error("CSV 引号未闭合，请检查文件格式");
  row.push(field);
  if (row.some((x) => x.trim() !== "")) {
    rows.push({ lineNumber: rowStartLine, cells: row });
  }
  return rows;
}

function findColExact(header: string[], candidates: readonly string[]): number {
  const normalized = header.map((h) => h.replace(/^\uFEFF/, "").trim());
  for (const c of candidates) {
    const exact = normalized.findIndex((h) => h === c);
    if (exact >= 0) return exact;
  }
  return -1;
}

function findColFuzzy(header: string[], candidates: readonly string[]): number {
  const exact = findColExact(header, candidates);
  if (exact >= 0) return exact;
  const normalized = header.map((h) => h.replace(/^\uFEFF/, "").trim());
  for (const c of candidates) {
    const idx = normalized.findIndex((h) => h.includes(c));
    if (idx >= 0) return idx;
  }
  return -1;
}

function isHourchordHeader(header: string[]): boolean {
  const cols = header.map((h) => h.replace(/^\uFEFF/, "").trim());
  return HOURCHORD_CSV_HEADERS.every((name) => cols.includes(name));
}

function parseDateValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const datePart = trimmed.match(/^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/)?.[1]
    ?? trimmed.replace(/\./g, "-");
  try {
    return normalizeDate(datePart.replace(/\./g, "-"));
  } catch {
    return null;
  }
}

function parseAmountValue(raw: string): number | null {
  const cleaned = raw.trim().replace(/[¥￥$,\s]/g, "");
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/** 账单「当前状态」里明确写出的退款金额（如「已退款(￥10.00)」「部分退款￥1,200.00」）。 */
function parseRefundAmount(text: string): number | null {
  const num = "((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\\.[0-9]+)?)(?![0-9,])";
  const patterns = [
    new RegExp(`(?:已退款|部分退款|退款成功|退款完成|退款金额)\\s*[:：]?\\s*[（(]\\s*[¥￥]?\\s*${num}\\s*元?\\s*[)）]`),
    new RegExp(`(?:已退款|部分退款|退款成功|退款完成|退款金额)\\s*[:：]?\\s*[¥￥]\\s*${num}`),
    new RegExp(`(?:已退款|部分退款|退款成功|退款完成|退款金额)\\s*[:：]?\\s*${num}\\s*元`),
    new RegExp(`退款金额\\s*[:：]?\\s*[¥￥]?\\s*${num}`),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const value = Number(match[1].replace(/,/g, ""));
    if (Number.isFinite(value)) return value;
  }
  return null;
}

function roundAmount(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** 第三方账单中可默认入账的终态；其余非空状态一律视为待核对。 */
const SETTLED_BILL_STATUS =
  /^(?:支付成功|交易成功|已支付|已完成|成功|已入账|已到账|收款成功|付款成功|转账成功|对方已收钱|对方已收款|已收钱|已收款|已存入零钱|交易完成|已转账|正常|success|completed)$/i;

function txnDuplicateKey(t: Pick<TxnInput, "日期" | "类型" | "金额" | "分类" | "账户" | "备注">): string {
  return [
    t.日期.trim(),
    t.类型,
    Number(t.金额).toFixed(2),
    t.账户.trim(),
    t.分类.trim(),
    t.备注.trim(),
  ].join("|");
}

function txnLooseDuplicateKey(t: Pick<TxnInput, "日期" | "类型" | "金额" | "分类" | "备注">): string {
  return [
    t.日期.trim(),
    t.类型,
    Number(t.金额).toFixed(2),
    (t.备注.trim() || t.分类.trim()).toLowerCase(),
  ].join("|");
}

/** 预览解析 CSV 账单（零写入）：优先识别本应用六列格式，再兼容第三方账单表头。 */
export function previewCsvBill(
  text: string,
  existingTxns: readonly Txn[] = [],
  existingAccounts: readonly Account[] = [],
  sourceName = "账单.csv",
): CsvImportPreview {
  const rows = parseCsvWithLines(text);
  if (rows.length < 2) {
    return {
      sourceName,
      format: "third_party",
      headerLine: 1,
      totalDataRows: 0,
      validRows: [],
      issues: [{ lineNumber: 1, kind: "error", reason: "CSV 内容为空或缺少表头" }],
      missingAccounts: [],
    };
  }

  // 查找真正的表头行（兼容支付宝/微信/银行前置说明行）
  let headerIndex = -1;
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const cells = rows[i].cells;
    if (isHourchordHeader(cells)) {
      headerIndex = i;
      break;
    }
    if (cells.length < 2 || cells.some((c) => c.trim().length > 32)) continue;
    const amtCol = findColFuzzy(cells, ["金额", "交易金额", "发生额", "金额(元)"]);
    const otherCol = findColFuzzy(cells, ["交易时间", "记账日期", "日期", "时间", "收/支", "收支", "类型"]);
    if (amtCol >= 0 && otherCol >= 0 && amtCol !== otherCol) {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex < 0) {
    return {
      sourceName,
      format: "third_party",
      headerLine: 1,
      totalDataRows: 0,
      validRows: [],
      issues: [{ lineNumber: 1, kind: "error", reason: "未找到「金额」列，请确认是账单 CSV" }],
      missingAccounts: [],
    };
  }

  const headerRow = rows[headerIndex];
  const header = headerRow.cells;
  const native = isHourchordHeader(header);

  const colType = native
    ? findColExact(header, ["类型"])
    : findColFuzzy(header, ["收/支", "收支", "资金流向", "类型", "交易类型"]);
  const colAmount = native
    ? findColExact(header, ["金额"])
    : findColFuzzy(header, ["金额", "交易金额", "发生额", "金额(元)"]);
  const colCategory = native
    ? findColExact(header, ["分类"])
    : findColFuzzy(header, ["交易分类", "分类", "类别", "消费类型"]);
  const colAccount = native
    ? findColExact(header, ["账户"])
    : findColFuzzy(header, ["账户", "支付方式", "收/付款方式", "交易方式", "卡号"]);
  const colDate = native
    ? findColExact(header, ["日期"])
    : findColFuzzy(header, ["交易时间", "记账日期", "日期", "时间"]);
  const colNote = native
    ? findColExact(header, ["备注"])
    : findColFuzzy(header, ["备注", "商品说明", "商品", "摘要", "说明"]);
  const colCounterparty = native ? -1 : findColFuzzy(header, ["交易对方", "对方", "商户名称"]);
  const colStatus = native ? -1 : findColFuzzy(header, ["当前状态", "交易状态", "状态"]);

  const existingAccountSet = new Set(existingAccounts.filter((a) => !a.archived).map((a) => a.name.trim()));
  const existingExactKeys = new Set(existingTxns.map((t) => txnDuplicateKey(t)));
  const existingLooseKeys = new Set(existingTxns.map((t) => txnLooseDuplicateKey(t)));
  const batchSeen = new Map<string, number>();

  const validRows: CsvPreviewRow[] = [];
  const issues: CsvImportIssue[] = [];
  const missingAccountSet = new Set<string>();
  let totalDataRows = 0;

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const { lineNumber, cells } = rows[i];
    if (!cells.some((c) => c.trim() !== "")) continue;
    totalDataRows++;

    const rawType = colType >= 0 ? String(cells[colType] ?? "").trim() : "";
    const rawStatus = colStatus >= 0 ? String(cells[colStatus] ?? "").trim() : "";
    const statusText = `${rawType} ${rawStatus}`.trim();

    // R09 账单状态细分（先识别明确终态；退款/未知状态在金额解析后单独核对）：
    // 支付失败、关闭、明确全额退款、退款记录/不计收支 → 跳过；
    // 退款失败/退款中、部分退款、金额不明及未识别状态 → 保留在预览但默认不选。
    const refundMentioned = /退款/.test(statusText);
    const refundFailure = /退款失败|退款被拒|退款未成功/.test(statusText);
    const refundProcessing = /退款中|退款处理中|退款待确认|退款审核|退款申请中/.test(statusText);
    const explicitFullRefund = /全额退款|已全额退款|全额退回|全额退还/.test(statusText);
    const neutralType = /冲正|不计收支|中性交易|退款/.test(rawType);
    const isFailed = !refundMentioned && (/(?:支付|交易|扣款|付款|转账)?失败|未支付|支付未完成|扣款未成功/.test(rawStatus)
      || /(?:支付|交易|扣款|付款|转账)失败/.test(rawType));
    const isClosed = /交易关闭|已关闭|已撤销|已取消|已作废|关闭交易/.test(rawStatus)
      || /撤销|冲正/.test(rawType);

    if (isFailed) {
      issues.push({ lineNumber, kind: "skipped", reason: `已跳过：交易/支付失败，未实际发生收支（${rawStatus || rawType}）` });
      continue;
    }
    if (isClosed) {
      issues.push({ lineNumber, kind: "skipped", reason: `已跳过：交易已关闭或已撤销（${rawStatus || rawType}）` });
      continue;
    }
    if (explicitFullRefund || neutralType) {
      issues.push({ lineNumber, kind: "skipped", reason: `已跳过：全额退款或不计收支记录（${rawType}${rawStatus ? " " + rawStatus : ""}）` });
      continue;
    }

    const rawAmountStr = String(cells[colAmount] ?? "").trim();
    const parsedAmount = parseAmountValue(rawAmountStr);
    if (parsedAmount === null) {
      issues.push({ lineNumber, kind: "error", reason: `金额无效：${rawAmountStr || "空"}` });
      continue;
    }
    if (parsedAmount === 0) {
      issues.push({ lineNumber, kind: "skipped", reason: "金额为 0，已跳过" });
      continue;
    }

    let kind: TxnKind | null = null;
    let amount = parsedAmount;
    if (colType >= 0) {
      if (rawType.includes("收入") || rawType === "收" || /^income$/i.test(rawType)) kind = "收入";
      else if (rawType.includes("支出") || rawType === "支" || /^expense$/i.test(rawType)) kind = "支出";
      else {
        issues.push({ lineNumber, kind: "skipped", reason: `收支类型不可识别或非收支项：${rawType || "空"}` });
        continue;
      }
      if (amount < 0) {
        issues.push({ lineNumber, kind: "error", reason: `已标明「${kind}」但金额为负数（${rawAmountStr}），请核对是否为退款或符号错误` });
        continue;
      }
    } else {
      kind = amount > 0 ? "收入" : "支出";
      amount = Math.abs(amount);
    }

    const rawDate = colDate >= 0 ? String(cells[colDate] ?? "").trim() : "";
    let date: string;
    if (colDate >= 0) {
      if (!rawDate) {
        issues.push({ lineNumber, kind: "error", reason: "缺少日期" });
        continue;
      }
      const normalized = parseDateValue(rawDate);
      if (!normalized) {
        issues.push({ lineNumber, kind: "error", reason: `日期无效：${rawDate}` });
        continue;
      }
      date = normalized;
    } else {
      date = todayStr();
    }

    let statusCategory: CsvBillStatusCategory = "success";
    let reviewWarning: string | undefined;
    if (refundFailure || refundProcessing) {
      statusCategory = "pending";
      reviewWarning = refundFailure
        ? `退款失败（${rawStatus || rawType}）：原支付可能仍已扣款，请核对后手动选择是否入账，默认不选`
        : `退款处理中或待确认（${rawStatus || rawType}）：退款结果或金额尚未确定，默认不选`;
      issues.push({ lineNumber, kind: "error", reason: reviewWarning });
    } else if (refundMentioned) {
      const refundAmount = parseRefundAmount(statusText);
      if (refundAmount === null) {
        if (/部分退款/.test(statusText)) {
          statusCategory = "partial_refund";
          reviewWarning = `部分退款（${rawStatus || rawType}）：账单未列明退款金额，实际净额待核对，默认不入账`;
        } else {
          statusCategory = "pending";
          reviewWarning = `退款状态未列明金额（${rawStatus || rawType}）：无法判断全额或部分退款，默认不入账`;
        }
        issues.push({ lineNumber, kind: "error", reason: reviewWarning });
      } else if (refundAmount <= 0) {
        statusCategory = "pending";
        reviewWarning = `退款金额异常（${rawStatus || rawType}）：退款金额 ${refundAmount} 无效，默认不入账`;
        issues.push({ lineNumber, kind: "error", reason: reviewWarning });
      } else if (refundAmount > amount) {
        statusCategory = "pending";
        reviewWarning = `退款金额异常（${rawStatus || rawType}）：退款 ${refundAmount} 超过交易金额 ${amount}，默认不入账`;
        issues.push({ lineNumber, kind: "error", reason: reviewWarning });
      } else if (refundAmount === amount) {
        issues.push({ lineNumber, kind: "skipped", reason: `已跳过：退款金额 ${refundAmount} 等于交易金额 ${amount}，属于全额退款` });
        continue;
      } else {
        const net = roundAmount(amount - refundAmount);
        if (net <= 0) {
          issues.push({ lineNumber, kind: "skipped", reason: `已跳过：退款后净额为 0（原金额 ${amount}，退款 ${refundAmount}），属于全额退款` });
          continue;
        }
        statusCategory = "partial_refund";
        amount = net;
        reviewWarning = `部分退款（${rawStatus || rawType}）：原金额 ${rawAmountStr}，已退 ${refundAmount}，按净额 ${net} 入账，请核对后手动选择`;
        issues.push({ lineNumber, kind: "error", reason: reviewWarning });
      }
    } else if (rawStatus !== "" && !SETTLED_BILL_STATUS.test(rawStatus)) {
      statusCategory = "pending";
      reviewWarning = `交易状态未识别或未最终完成（${rawStatus}）：金额或入账状态待确认，默认不入账`;
      issues.push({ lineNumber, kind: "error", reason: reviewWarning });
    }

    let category = "";
    let note = "";
    if (native) {
      category = String(cells[colCategory] ?? "").trim() || "其他";
      note = String(cells[colNote] ?? "").trim();
    } else {
      const rawCat = colCategory >= 0 ? String(cells[colCategory] ?? "").trim() : "";
      const rawNote = colNote >= 0 ? String(cells[colNote] ?? "").trim() : "";
      const counterparty = colCounterparty >= 0 ? String(cells[colCounterparty] ?? "").trim() : "";
      category = (rawCat || "其他").slice(0, 20);
      const noteParts = [counterparty, rawNote].filter((v, idx, arr) => v && arr.indexOf(v) === idx && v !== "/");
      note = noteParts.join(" · ");
    }

    const rawAccount = colAccount >= 0 ? String(cells[colAccount] ?? "").trim() : "";
    let accountStatus: CsvPreviewRow["accountStatus"];
    if (!rawAccount || rawAccount === "/") {
      accountStatus = "empty";
      missingAccountSet.add("");
    } else if (existingAccountSet.has(rawAccount)) {
      accountStatus = "matched";
    } else {
      accountStatus = "missing";
      missingAccountSet.add(rawAccount);
    }

    const input: TxnInput = {
      类型: kind,
      金额: amount,
      分类: category,
      账户: rawAccount && rawAccount !== "/" ? rawAccount : "",
      日期: date,
      备注: note,
    };

    const exactKey = txnDuplicateKey(input);
    const looseKey = txnLooseDuplicateKey(input);
    let duplicate = false;
    let duplicateReason: string | undefined;
    if (existingExactKeys.has(exactKey) || existingLooseKeys.has(looseKey)) {
      duplicate = true;
      duplicateReason = "与账本已有流水疑似重复";
    } else if (batchSeen.has(exactKey)) {
      duplicate = true;
      duplicateReason = `与文件第 ${batchSeen.get(exactKey)} 行重复`;
    } else {
      batchSeen.set(exactKey, lineNumber);
    }

    validRows.push({
      rowKey: `line-${lineNumber}-${i}`,
      lineNumber,
      input,
      rawAccount: rawAccount === "/" ? "" : rawAccount,
      accountStatus,
      duplicate,
      duplicateReason,
      statusCategory,
      ...(reviewWarning ? { reviewWarning } : {}),
      selected: !duplicate && !reviewWarning,
    });
  }

  return {
    sourceName,
    format: native ? "hourchord" : "third_party",
    headerLine: headerRow.lineNumber,
    totalDataRows,
    validRows,
    issues,
    missingAccounts: [...missingAccountSet],
  };
}

export interface AccountMappingChoice {
  mode: "map" | "create";
  targetName: string;
}

/** 根据预览选择与账户映射生成最终待入库流水与需新建账户清单（纯函数，零副作用）。 */
export function resolveCsvImportSelection(
  preview: CsvImportPreview,
  selectedKeys: ReadonlySet<string>,
  accountMappings: Record<string, AccountMappingChoice>,
  fallbackAccount: string,
  existingAccounts: readonly Account[],
): { txns: TxnInput[]; newAccounts: { name: string; type: string; balance: number; archived: boolean }[] } {
  const existingNames = new Set(existingAccounts.filter((a) => !a.archived).map((a) => a.name.trim()));
  const createdNames = new Set<string>();
  const newAccounts: { name: string; type: string; balance: number; archived: boolean }[] = [];
  const txns: TxnInput[] = [];

  for (const row of preview.validRows) {
    if (!selectedKeys.has(row.rowKey)) continue;
    let account = row.input.账户;
    if (row.accountStatus !== "matched") {
      const mapping = accountMappings[row.rawAccount];
      if (mapping) {
        account = mapping.targetName.trim() || fallbackAccount;
        if (mapping.mode === "create" && account && !existingNames.has(account) && !createdNames.has(account)) {
          createdNames.add(account);
          newAccounts.push({ name: account, type: "电子钱包", balance: 0, archived: false });
        }
      } else {
        account = row.rawAccount || fallbackAccount || "导入";
      }
    }
    if (!account) account = fallbackAccount || "导入";
    txns.push({ ...row.input, 账户: account });
  }
  return { txns, newAccounts };
}

/* 兼容旧接口：同步导入 CSV 账单（优先识别本应用六列格式，保持旧单测契约） */
export function importCsvBill(
  text: string,
  createRecord: (k: "txn", obj: TxnInput) => string,
  onResult: (imported: number, error?: string) => void,
): void {
  const rows = parseCsvWithLines(text);
  if (rows.length < 2) {
    onResult(0, "CSV 内容为空或缺少表头");
    return;
  }
  const header = rows[0].cells;
  const native = isHourchordHeader(header);
  const colDate = native ? findColExact(header, ["日期"]) : findColFuzzy(header, ["交易时间", "记账日期", "日期", "时间"]);
  const colType = native ? findColExact(header, ["类型"]) : findColFuzzy(header, ["收/支", "收支", "资金流向", "类型", "交易类型"]);
  const colAmount = native ? findColExact(header, ["金额"]) : findColFuzzy(header, ["金额", "交易金额", "发生额"]);
  const colCategory = native ? findColExact(header, ["分类"]) : findColFuzzy(header, ["交易分类", "分类", "类别"]);
  const colAccount = native ? findColExact(header, ["账户"]) : findColFuzzy(header, ["账户", "支付方式", "收/付款方式"]);
  const colNote = native
    ? findColExact(header, ["备注"])
    : findColFuzzy(header, ["商品说明", "商品", "备注", "摘要", "交易对方", "对方"]);

  if (colAmount < 0) {
    onResult(0, "未找到「金额」列，请确认是账单 CSV");
    return;
  }

  let imported = 0;
  let skipped = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i].cells;
    if (!r || r.length === 0) continue;
    let amount = Number(String(r[colAmount] ?? "").replace(/[¥￥$,\s]/g, ""));
    if (!Number.isFinite(amount)) throw Error(`第 ${rows[i].lineNumber} 行金额无效`);
    if (!amount) {
      skipped++;
      continue;
    }
    let kind: TxnKind | null = null;
    if (colType >= 0) {
      const t = String(r[colType] ?? "").trim();
      if (/退款|冲正|撤销|不计收支/.test(t)) {
        skipped++;
        continue;
      }
      if (t.includes("收入") || t === "收") kind = "收入";
      else if (t.includes("支出") || t === "支") kind = "支出";
    } else {
      kind = amount > 0 ? "收入" : "支出";
      amount = Math.abs(amount);
    }
    if (!kind) {
      skipped++;
      continue;
    }
    amount = Math.abs(amount);
    const rawDate = colDate >= 0 ? String(r[colDate] ?? "").trim() : "";
    const date = normalizeDate(rawDate ? rawDate.match(/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/)?.[0]?.replace(/\./g, "-") || rawDate : todayStr());
    const rawCat = colCategory >= 0 ? String(r[colCategory] ?? "").trim() : "";
    const rawNote = colNote >= 0 ? String(r[colNote] ?? "").trim() : "";
    const rawAccount = colAccount >= 0 ? String(r[colAccount] ?? "").trim() : "";
    const category = native ? (rawCat || "其他") : (rawCat || rawNote || "其他").slice(0, 20);
    const note = native ? rawNote : rawNote;
    const account = rawAccount || "导入";
    createRecord("txn", {
      类型: kind,
      金额: amount,
      分类: category,
      账户: account,
      日期: date.slice(0, 10),
      备注: note,
    });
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
  records.forEach((record) => createRecord("schedule", record));
  onResult(records.length);
}

/* ---------- JSON-LD 导入（schema.org Event/Payment） ---------- */
export function importJsonLd(
  text: string,
  createRecord: (k: "schedule" | "txn", obj: ScheduleInput | TxnInput) => string,
  onResult: (imported: number) => void,
): void {
  let doc: {
    events?: { name?: string; startDate?: string; location?: { name?: string } }[];
    payments?: { "@type"?: string; name?: string; amount?: { value?: string | number }; paymentDate?: string }[];
  };
  try {
    doc = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("JSON 文件格式无效");
  }
  if (
    !doc ||
    typeof doc !== "object" ||
    (doc.events !== undefined && !Array.isArray(doc.events)) ||
    (doc.payments !== undefined && !Array.isArray(doc.payments))
  ) {
    throw Error("JSON-LD 数据格式无效");
  }
  let imported = 0;
  for (const e of doc.events || []) {
    if (!e.name) continue;
    const [datePart, timePart = ""] = (e.startDate || "").split("T");
    let date = normalizeDate(datePart || todayStr()),
      time = timePart.slice(0, 5);
    if (time && !validTime(time)) throw Error("日程时间无效");
    if (timePart && /(?:Z|[+-]\d{2}:\d{2})$/.test(timePart)) {
      const local = new Date(e.startDate!);
      if (!Number.isFinite(local.getTime())) throw Error("日程时区或时间无效");
      date = fmtDate(local);
      time = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
    }
    createRecord("schedule", {
      标题: e.name,
      日期: date,
      开始时间: time,
      结束时间: "",
      全天: !time,
      地点: e.location?.name || "",
      备注: "",
      remind: false,
    });
    imported++;
  }
  for (const p of doc.payments || []) {
    const kind = p["@type"] === "ReceiveAction" ? "收入" : "支出";
    const amt = finiteAmount(p.amount?.value);
    createRecord("txn", {
      类型: kind,
      金额: amt,
      分类: (p.name || "其他").slice(0, 10),
      账户: "导入",
      日期: normalizeDate((p.paymentDate || "").split("T")[0] || todayStr()),
      备注: p.name || "",
    });
    imported++;
  }
  onResult(imported);
}
