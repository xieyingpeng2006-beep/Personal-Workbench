import type { AppState, AttachmentMeta } from "./types";
import { normalizeDate, validTime } from "./validation";

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("备份对象格式无效");
  return value as Record<string, unknown>;
};
const text = (value: unknown): string => {
  if (typeof value !== "string") throw Error("备份文本字段无效");
  return value;
};
const bool = (value: unknown): boolean => {
  if (typeof value !== "boolean") throw Error("备份布尔字段无效");
  return value;
};
const number = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw Error("备份金额无效");
  return value;
};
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
): T[] {
  if (!Array.isArray(value) || value.length > 100_000)
    throw Error("备份记录数量或格式无效");
  const ids = new Set<string>();
  return value.map((item) => {
    const row = object(item),
      id = text(row.id);
    if (!id || ids.has(id)) throw Error("备份含空 ID 或重复 ID");
    ids.add(id);
    return read(row);
  });
}
export function encodeBackup(state: AppState): string {
  return JSON.stringify(
    {
      version: 2,
      scope: "workbench-business",
      exportedAt: new Date().toISOString(),
      ...state,
    },
    null,
    2,
  );
}
export function decodeBackup(
  raw: string,
  current: AppState,
): { state: AppState; warning: string } {
  const doc = object(JSON.parse(raw.replace(/^\uFEFF/, "")));
  if (doc.version !== 1 && doc.version !== 2) throw Error("不支持的备份版本");
  if (doc.version === 2 && doc.scope !== "workbench-business")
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
    }),
    todo: rows(doc.todo, (row) => {
      const priority = text(row.优先级),
        status = text(row.状态),
        due = text(row.截止日期);
      if (
        !["P0", "P1", "P2", "P3"].includes(priority) ||
        !["待办", "进行中", "已完成", "已取消"].includes(status)
      )
        throw Error("待办状态或优先级无效");
      return {
        id: text(row.id),
        标题: text(row.标题),
        优先级: priority as AppState["todo"][number]["优先级"],
        状态: status as AppState["todo"][number]["状态"],
        截止日期: due ? normalizeDate(due) : "",
        备注: text(row.备注),
        parent_id: text(row.parent_id ?? ""),
        focus: bool(row.focus ?? false),
        attachments: attachments(row.attachments),
      };
    }),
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
    }),
    accounts:
      doc.accounts === undefined && doc.version === 1
        ? current.accounts
        : rows(doc.accounts, (row) => ({
            id: text(row.id),
            name: text(row.name),
            type: text(row.type),
            balance: number(row.balance),
            archived: bool(row.archived),
          })),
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
      if (!parents.has(parent) || visited.has(parent))
        throw Error("待办父子关系缺失或存在循环");
      visited.add(parent);
      parent = parents.get(parent)!;
    }
    for (const id of visited) checked.add(id);
  }
  return {
    state,
    warning:
      doc.accounts === undefined
        ? "旧版备份没有账户信息，将保留当前账户。"
        : "",
  };
}
