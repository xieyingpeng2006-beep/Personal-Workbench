import { cycles, statuses, templates, type Center } from "./taskCenter";
import { timing } from "./todoTiming";
import { parseDate, type AppState, type AttachmentMeta } from "./types";
import { normalizeDate, validTime } from "./validation";

export interface BackupBriefReport {
  id: string;
  day: string;
  period: "morning" | "evening";
  title: string;
  content: string;
  source: "manual" | "scheduled" | "task_manual";
  related_json: string;
  content_hash: string;
  created_at: number;
}

export interface BackupJournalEntry {
  id: string;
  day: string;
  title: string;
  content: string;
  kind: "text" | "reply" | "audio";
  source_session_id: string | null;
  audio_id: string | null;
  audio_name: string | null;
  audio_duration_ms: number | null;
  transcript_status: "none" | "done" | "unavailable" | "failed";
  transcript_note: string;
  created_at: number;
  updated_at: number;
}

export interface BackupFinanceBatch {
  id: string;
  source_name: string;
  created_at: number;
  status: "active" | "undone";
  undone_at: number | null;
  records_json: string;
}

export interface BusinessBackupExtras {
  taskCenter: {
    tasks: unknown[];
    history: unknown[];
    seen: Record<string, string>;
  };
  briefReports: BackupBriefReport[];
  journalEntries: BackupJournalEntry[];
  financeImportBatches: BackupFinanceBatch[];
}

/** 已通过 validateExtras 的扩展区块：taskCenter 已转换为类型可靠的 Center。 */
export type ValidatedBusinessExtras = Omit<BusinessBackupExtras, "taskCenter"> & { taskCenter: Center };

const MAX_TIMESTAMP = 8_640_000_000_000_000;
const MAX_CENTER_HISTORY = 500;
const MAX_CENTER_SEEN = 100_000;
const MAX_ADVANCE_MINUTES = 10_080;
const SLOT_PATTERN = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/;
const SEEN_KEY_PATTERN = /^todo:[\s\S]+$/;
const SEEN_VALUE_PATTERN = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d\/(0|[1-9]\d*)$/;
const AUDIO_ID_PATTERN = /^[0-9a-f]{64}$/;

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("备份对象格式无效");
  return value as Record<string, unknown>;
};
const text = (value: unknown): string => {
  if (typeof value !== "string") throw Error("备份文本字段无效");
  return value;
};
const optionalText = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw Error("备份可选文本字段无效");
  return value;
};
const bool = (value: unknown): boolean => {
  if (typeof value !== "boolean") throw Error("备份布尔字段无效");
  return value;
};
const number = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw Error("备份数值无效");
  return value;
};
const optionalNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  return number(value);
};
function entryError(section: string, index: number, id: unknown, cause: unknown): Error {
  const label = typeof id === "string" && id.trim()
    ? `（ID：${id.length > 80 ? id.slice(0, 80) + "…" : id}）`
    : "";
  const message = cause instanceof Error ? cause.message : String(cause);
  return Error(`${section}第 ${index + 1} 条${label}无效：${message}`);
}
/** 时间戳必须是非负安全整数毫秒值，避免把 Date 无法表示或负数的值写入数据库。 */
function timestamp(value: unknown, what = "时间"): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw Error(`${what}无效`);
  const result = value;
  if (!Number.isSafeInteger(result) || result < 0 || result > MAX_TIMESTAMP)
    throw Error(`${what}无效`);
  return result;
}
function attachments(value: unknown): AttachmentMeta[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw Error("附件格式无效");
  return value.map((item) => {
    const row = object(item);
    return { name: text(row.name), dataUrl: text(row.dataUrl) };
  });
}
function rows<T>(
  value: unknown,
  read: (row: Record<string, unknown>) => T,
  section = "备份记录",
): T[] {
  if (!Array.isArray(value) || value.length > 100_000)
    throw Error(`${section}数量或格式无效（最多 100000 条）`);
  const ids = new Set<string>();
  return value.map((item, index) => {
    let id: unknown;
    try {
      const row = object(item);
      id = row.id;
      if (typeof row.id !== "string" || !row.id.trim()) throw Error("ID 为空或缺失");
      if (ids.has(row.id)) throw Error("ID 重复");
      ids.add(row.id);
      return read(row);
    } catch (error) {
      throw entryError(section, index, id, error);
    }
  });
}

/** 任务中心备份校验：逐条核对 ID、时间、状态、重复规则、last/activatedAt 与 seen 键值。 */
export function validateCenter(tc: BusinessBackupExtras["taskCenter"]): Center {
  if (!tc || typeof tc !== "object" || Array.isArray(tc)) throw Error("任务中心备份格式无效");
  const root = tc as unknown as Record<string, unknown>;
  if (!Array.isArray(root.tasks)) throw Error("任务中心备份缺少任务列表");
  if (!Array.isArray(root.history)) throw Error("任务中心备份缺少历史记录列表");
  if (!root.seen || typeof root.seen !== "object" || Array.isArray(root.seen))
    throw Error("任务中心备份缺少已提醒记录或格式无效");

  const tasks = rows(root.tasks, (row) => {
    const id = text(row.id), title = text(row.title), status = text(row.status);
    if (!title.trim()) throw Error("名称为空");
    if (title.length > 120) throw Error("名称超过 120 字");
    if (!(statuses as readonly unknown[]).includes(status)) throw Error(`状态无效：${status}`);
    const date = text(row.date ?? ""), time = text(row.time ?? "");
    if (date) {
      let normalized: string;
      try { normalized = normalizeDate(date); } catch { throw Error(`日期无效：${date}`); }
      if (normalized !== date) throw Error(`日期格式无效：${date}`);
    }
    if (time && !validTime(time)) throw Error(`时间无效：${time}`);
    const notify = bool(row.notify ?? false);
    const cycle = row.cycle, template = row.template;
    if (cycle !== undefined && !(cycles as readonly unknown[]).includes(cycle))
      throw Error(`重复规则无效：${String(cycle)}`);
    if (template !== undefined && !(templates as readonly unknown[]).includes(template))
      throw Error(`任务模板无效：${String(template)}`);
    if ((cycle || notify) && (!date || !time)) throw Error("定时或通知任务缺少日期或时间");

    let last: string | undefined;
    if (row.last !== undefined) {
      if (typeof row.last !== "string" || !SLOT_PATTERN.test(row.last) || !validTime(row.last.slice(11)))
        throw Error(`last 时间无效：${String(row.last)}`);
      const lastValue = row.last;
      try {
        if (normalizeDate(lastValue.slice(0, 10)) !== lastValue.slice(0, 10)) throw Error("日期未补零");
      } catch { throw Error(`last 日期无效：${lastValue}`); }
      if (!date || !time) throw Error("last 缺少对应的任务日期或时间");
      if (lastValue.slice(11) !== time) throw Error(`last 与任务时间不一致：${lastValue}`);
      const lastDate = lastValue.slice(0, 10);
      if (lastDate < date) throw Error(`last 早于任务起始日期：${lastValue}`);
      if (cycle === "每周") {
        if (parseDate(lastDate).getDay() !== parseDate(date).getDay())
          throw Error(`last 与每周任务的星期不一致：${lastValue}`);
      } else if (cycle === "每天") {
        // 每天任务的 last 可以是起始日期之后的任意一天，但必须与任务时间一致。
      } else if (lastValue !== `${date}T${time}`) {
        throw Error(`last 与任务计划不一致：${lastValue}`);
      }
      last = lastValue;
    }

    let activatedAt: number | undefined;
    if (row.activatedAt !== undefined) {
      const value = row.activatedAt;
      if (typeof value !== "number") throw Error("activatedAt 时间无效");
      if (!Number.isSafeInteger(value) || value < 0 || value > MAX_TIMESTAMP)
        throw Error("activatedAt 时间无效");
      activatedAt = value;
    }

    const task = {
      ...row,
      id,
      title,
      status,
      date,
      time,
      notify,
      note: text(row.note ?? ""),
      source: text(row.source ?? "手动"),
    } as unknown as Center["tasks"][number];
    if (cycle !== undefined) task.cycle = cycle as Center["tasks"][number]["cycle"];
    if (template !== undefined) task.template = template as Center["tasks"][number]["template"];
    if (last !== undefined) task.last = last;
    if (activatedAt !== undefined) task.activatedAt = activatedAt;
    return task;
  }, "任务中心");

  if (root.history.length > MAX_CENTER_HISTORY)
    throw Error(`任务中心历史记录超过 ${MAX_CENTER_HISTORY} 条上限（实际 ${root.history.length} 条）`);
  // history.id 指向的任务可能已被删除（历史仍需保留），因此只校验非空 ID 与字段/时间，
  // 不要求任务仍存在于 tasks 中；seen 的待办 ID 同理（可能已删除，待下次 tick 重建）。
  const history = root.history.map((item, index) => {
    let id: unknown;
    try {
      const row = object(item);
      id = row.id;
      if (typeof row.id !== "string" || !row.id.trim()) throw Error("ID 为空或缺失");
      const at = timestamp(row.at, "时间");
      // 待办标题可能为空/来自旧数据，历史标题只要求是文本，不因空标题拒绝整份备份。
      return { at, text: text(row.text), source: text(row.source), title: text(row.title), id: row.id };
    } catch (error) {
      throw entryError("任务中心历史记录", index, id, error);
    }
  });

  const seen: Record<string, string> = {};
  const rawSeen = root.seen as Record<string, unknown>;
  const seenKeys = Object.keys(rawSeen);
  if (seenKeys.length > MAX_CENTER_SEEN)
    throw Error(`任务中心已提醒记录超过 ${MAX_CENTER_SEEN} 条上限`);
  // seen 的值由 tick 写入：`YYYY-MM-DDTHH:MM/<提前分钟数>`；键固定为 `todo:<待办ID>`。
  for (const key of seenKeys) {
    const shownKey = key.length > 120 ? key.slice(0, 120) + "…" : key;
    if (!SEEN_KEY_PATTERN.test(key)) throw Error(`任务中心已提醒记录键无效：${shownKey}`);
    const raw = rawSeen[key];
    if (typeof raw !== "string") throw Error(`任务中心已提醒记录值无效（${shownKey}）：不是文本`);
    const match = SEEN_VALUE_PATTERN.exec(raw);
    if (!match) throw Error(`任务中心已提醒记录值无效（${shownKey}）：${raw.slice(0, 120)}`);
    try {
      if (normalizeDate(match[1]) !== match[1]) throw Error("日期未补零");
    } catch {
      throw Error(`任务中心已提醒记录日期无效（${shownKey}）：${match[1]}`);
    }
    if (Number(match[2]) > MAX_ADVANCE_MINUTES)
      throw Error(`任务中心已提醒记录提前量无效（${shownKey}）：${match[2]}`);
    seen[key] = raw;
  }

  return { tasks, history, seen };
}

function validateRelatedJson(raw: string): void {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw Error("简报关联数据不是有效 JSON"); }
  const rel = object(parsed);
  if (rel.scheduleDay !== undefined && typeof rel.scheduleDay !== "string")
    throw Error("简报关联日程日期格式无效");
  if (typeof rel.scheduleDay === "string" && rel.scheduleDay) normalizeDate(rel.scheduleDay);
  for (const field of ["schedules", "todos", "approvals"] as const) {
    const list = rel[field];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw Error(`简报关联数据 ${field} 不是数组`);
    if (list.length > 500) throw Error(`简报关联数据 ${field} 数量过多`);
    list.forEach((item, index) => {
      let id: unknown;
      try {
        const row = object(item);
        id = row.id;
        if (typeof row.id !== "string" || !row.id.trim()) throw Error("ID 为空或缺失");
        if (typeof row.title !== "string") throw Error("标题格式无效");
        if (field === "schedules" && row.time !== undefined && typeof row.time !== "string")
          throw Error("时间格式无效");
        if (field === "todos") {
          if (row.due !== undefined && typeof row.due !== "string") throw Error("截止日期格式无效");
          if (typeof row.due === "string" && row.due) normalizeDate(row.due);
          if (row.overdue !== undefined && typeof row.overdue !== "boolean") throw Error("逾期标记格式无效");
        }
      } catch (error) {
        throw entryError(`简报关联 ${field}`, index, id, error);
      }
    });
  }
}

function validateFinanceRecords(recordsJson: string): void {
  let parsed: unknown;
  try { parsed = JSON.parse(recordsJson); } catch { throw Error("导入批次记录 JSON 损坏"); }
  if (!Array.isArray(parsed)) throw Error("导入批次记录格式无效");
  if (parsed.length > 100_000) throw Error("导入批次记录数量过多");
  const ids = new Set<string>();
  parsed.forEach((item, index) => {
    let id: unknown;
    try {
      const record = object(item);
      id = record.id;
      if (typeof record.id !== "string" || !record.id.trim()) throw Error("记录 ID 为空或缺失");
      if (ids.has(record.id)) throw Error("记录 ID 重复");
      ids.add(record.id);
      const snapshot = object(record.snapshot);
      if (snapshot.id !== record.id) throw Error("快照 ID 与记录 ID 不一致");
      const kind = text(snapshot.类型);
      if (kind !== "收入" && kind !== "支出") throw Error("快照类型无效");
      if (number(snapshot.金额) <= 0) throw Error("快照金额无效");
      text(snapshot.分类);
      text(snapshot.账户);
      normalizeDate(text(snapshot.日期));
      text(snapshot.备注);
    } catch (error) {
      throw entryError("导入批次记录", index, id, error);
    }
  });
}

function decodeExtras(raw: unknown): ValidatedBusinessExtras {
  const doc = object(raw);
  if (!doc.taskCenter || typeof doc.taskCenter !== "object" || Array.isArray(doc.taskCenter))
    throw Error("任务中心备份缺失或格式无效");
  const taskCenter = validateCenter(doc.taskCenter as unknown as BusinessBackupExtras["taskCenter"]);
  const briefReports = rows(doc.briefReports, (row) => {
    const period = text(row.period);
    const source = text(row.source);
    if (period !== "morning" && period !== "evening") throw Error("简报时段格式无效");
    if (source !== "manual" && source !== "scheduled" && source !== "task_manual") throw Error("简报来源格式无效");
    const relatedJson = text(row.related_json);
    validateRelatedJson(relatedJson);
    return {
      id: text(row.id),
      day: normalizeDate(text(row.day)),
      period: period as BackupBriefReport["period"],
      title: text(row.title),
      content: text(row.content),
      source: source as BackupBriefReport["source"],
      related_json: relatedJson,
      content_hash: text(row.content_hash),
      created_at: timestamp(row.created_at, "创建时间"),
    };
  }, "早晚简报");
  const journalEntries = rows(doc.journalEntries, (row) => {
    const kind = text(row.kind);
    const transcriptStatus = text(row.transcript_status);
    if (kind !== "text" && kind !== "reply" && kind !== "audio") throw Error("日记类型格式无效");
    if (!["none", "done", "unavailable", "failed"].includes(transcriptStatus)) throw Error("日记转写状态无效");
    const audioId = optionalText(row.audio_id);
    if (audioId !== null && !AUDIO_ID_PATTERN.test(audioId))
      throw Error(`录音引用格式无效：${audioId.slice(0, 80)}`);
    const duration = optionalNumber(row.audio_duration_ms);
    if (duration !== null && (!Number.isSafeInteger(duration) || duration < 0)) throw Error("录音时长无效");
    return {
      id: text(row.id),
      day: normalizeDate(text(row.day)),
      title: text(row.title),
      content: text(row.content),
      kind: kind as BackupJournalEntry["kind"],
      source_session_id: optionalText(row.source_session_id),
      audio_id: audioId,
      audio_name: optionalText(row.audio_name),
      audio_duration_ms: duration,
      transcript_status: transcriptStatus as BackupJournalEntry["transcript_status"],
      transcript_note: text(row.transcript_note),
      created_at: timestamp(row.created_at, "创建时间"),
      updated_at: timestamp(row.updated_at, "更新时间"),
    };
  }, "日记");
  const financeImportBatches = rows(doc.financeImportBatches, (row) => {
    const status = text(row.status);
    if (status !== "active" && status !== "undone") throw Error("导入批次状态无效");
    const recordsJson = text(row.records_json);
    validateFinanceRecords(recordsJson);
    const undoneAt = optionalNumber(row.undone_at);
    if (status === "active" && undoneAt !== null) throw Error("未撤销批次不应包含撤销时间");
    if (status === "undone" && undoneAt === null) throw Error("已撤销批次缺少撤销时间");
    return {
      id: text(row.id),
      source_name: text(row.source_name),
      created_at: timestamp(row.created_at, "创建时间"),
      status: status as BackupFinanceBatch["status"],
      undone_at: undoneAt === null ? null : timestamp(undoneAt, "撤销时间"),
      records_json: recordsJson,
    };
  }, "账单导入批次");
  return {
    taskCenter,
    briefReports,
    journalEntries,
    financeImportBatches,
  };
}

/** 校验并规范化 v3 扩展业务区块（供 bulkWrite 在事务前统一复核，避免绕过 decodeBackup）。 */
export function validateExtras(raw: unknown): ValidatedBusinessExtras {
  return decodeExtras(raw);
}

export function encodeBackup(state: AppState, extras?: BusinessBackupExtras): string {
  return JSON.stringify(
    {
      version: extras ? 3 : 2,
      scope: "workbench-business",
      exportedAt: new Date().toISOString(),
      ...state,
      ...(extras ? { extras } : {}),
    },
    null,
    2,
  );
}

export function decodeBackup(
  raw: string,
  current: AppState,
): { state: AppState; warning: string; extras?: BusinessBackupExtras } {
  let parsed: unknown;
  try { parsed = JSON.parse(raw.replace(/^\uFEFF/, "")); } catch { throw Error("备份文件不是有效的 JSON"); }
  const doc = object(parsed);
  if (doc.version !== 1 && doc.version !== 2 && doc.version !== 3) throw Error("不支持的备份版本");
  if ((doc.version === 2 || doc.version === 3) && doc.scope !== "workbench-business")
    throw Error("备份范围无效");
  const settings = object(doc.settings);
  const budget = number(settings.budget);
  if (budget < 0) throw Error("预算不能为负数");
  const state: AppState = {
    schedule: rows(doc.schedule, (row) => {
      const start = text(row.开始时间),
        end = text(row.结束时间);
      if ((start && !validTime(start)) || (end && !validTime(end)))
        throw Error("日程时间格式无效");
      return {
        id: text(row.id),
        标题: text(row.标题),
        日期: normalizeDate(text(row.日期)),
        开始时间: start,
        结束时间: end,
        全天: bool(row.全天),
        地点: text(row.地点),
        备注: text(row.备注),
        remind: bool(row.remind ?? false),
        attachments: attachments(row.attachments),
      };
    }, "日程"),
    todo: rows(doc.todo, (row) => {
      const priority = text(row.优先级),
        status = text(row.状态),
        due = text(row.截止日期);
      if (
        !["P0", "P1", "P2", "P3"].includes(priority) ||
        !["待办", "进行中", "已完成", "已取消"].includes(status)
      )
        throw Error("待办状态或优先级无效");
      const dueDate = due ? normalizeDate(due) : "";
      return {
        id: text(row.id),
        标题: text(row.标题),
        优先级: priority as AppState["todo"][number]["优先级"],
        状态: status as AppState["todo"][number]["状态"],
        截止日期: dueDate,
        timing: timing(row.timing, dueDate),
        备注: text(row.备注),
        parent_id: text(row.parent_id ?? ""),
        focus: bool(row.focus ?? false),
        attachments: attachments(row.attachments),
      };
    }, "待办"),
    txn: rows(doc.txn, (row) => {
      const kind = text(row.类型),
        amount = number(row.金额);
      if (!["收入", "支出"].includes(kind) || amount <= 0)
        throw Error("流水类型或金额无效");
      return {
        id: text(row.id),
        类型: kind as "收入" | "支出",
        金额: amount,
        分类: text(row.分类),
        账户: text(row.账户),
        日期: normalizeDate(text(row.日期)),
        备注: text(row.备注),
      };
    }, "流水"),
    accounts:
      doc.accounts === undefined && doc.version === 1
        ? current.accounts
        : rows(doc.accounts, (row) => ({
            id: text(row.id),
            name: text(row.name),
            type: text(row.type),
            balance: number(row.balance),
            archived: bool(row.archived),
          }), "账户"),
    settings: {
      budget,
      reduceTransparency: bool(settings.reduceTransparency),
      taskFile: text(settings.taskFile),
    },
  };
  const parents = new Map(state.todo.map((row) => [row.id, row.parent_id]));
  const checked = new Set<string>();
  for (const row of state.todo) {
    const visited = new Set<string>();
    let parent = row.id;
    while (parent && !checked.has(parent)) {
      if (!parents.has(parent))
        throw Error(`待办父子关系引用缺失：${row.id} 的父级 ${parent} 不存在`);
      if (visited.has(parent))
        throw Error(`待办父子关系存在循环：${row.id}`);
      visited.add(parent);
      parent = parents.get(parent)!;
    }
    for (const id of visited) checked.add(id);
  }
  const extras = doc.extras !== undefined ? decodeExtras(doc.extras) : undefined;
  if (doc.version === 3 && !extras) throw Error("v3 业务备份缺少扩展业务区块");
  const warnings: string[] = [];
  if (doc.accounts === undefined) {
    warnings.push("旧版备份没有账户信息，将保留当前账户。");
  }
  if (!extras) {
    warnings.push("此为旧版业务备份，不含任务中心、早晚简报、日记与账单导入批次；恢复将仅覆盖日程、待办、流水、账户与设置，其余模块保持原状。");
  } else if (extras.journalEntries.some((entry) => !!entry.audio_id)) {
    warnings.push("JSON 备份不含录音音频原文件；若原音频仍在当前本机文件库中，恢复后可继续回放，否则仅保留文字记录。");
  }
  return {
    state,
    warning: warnings.join("\n"),
    ...(extras ? { extras } : {}),
  };
}
