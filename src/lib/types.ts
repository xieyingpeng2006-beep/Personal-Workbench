export interface AttachmentMeta {
  name: string;
  dataUrl: string; // 图片/小文件以 data URL 存储（个人工具，≤2MB/个）
}

export interface ScheduleEvent {
  id: string;
  标题: string;
  日期: string;
  开始时间: string;
  结束时间: string;
  全天: boolean;
  地点: string;
  备注: string;
  remind: boolean; // 是否提醒
  attachments?: AttachmentMeta[]; // 备注附件（照片/文件）
}

export type Priority = "P0" | "P1" | "P2" | "P3";
export type TodoStatus = "待办" | "进行中" | "已完成" | "已取消";

export interface TodoItem {
  timing?: import("./todoTiming").Timing;
  id: string;
  标题: string;
  优先级: Priority;
  截止日期: string;
  状态: TodoStatus;
  备注: string;
  parent_id: string; // 子任务的父级 id（空字符串 = 顶级任务）
  focus: boolean; // 今日聚焦
  attachments?: AttachmentMeta[]; // 备注附件（照片/文件）
}

export type TxnKind = "支出" | "收入";

export interface Txn {
  id: string;
  类型: TxnKind;
  金额: number;
  分类: string;
  账户: string;
  日期: string;
  备注: string;
}

export interface Account {
  id: string;
  name: string;
  type: string;
  balance: number;
  archived: boolean;
}

export interface Settings {
  budget: number;
  reduceTransparency: boolean;
  taskFile: string;
}

export interface AppState {
  schedule: ScheduleEvent[];
  todo: TodoItem[];
  txn: Txn[];
  accounts: Account[];
  settings: Settings;
}

export type ViewKey = "today" | "schedule" | "timeline" | "todo" | "finance" | "journal" | "plan" | "review" | "agent" | "usage" | "settings";

export interface ScheduleDraft {
  date: string;
  start?: string;
  end?: string;
  allDay?: boolean;
  title?: string;
  location?: string;
  note?: string;
  attachments?: AttachmentMeta[];
}

export interface TodoDraft {
  date?: string;
  start?: string;
  dueTime?: string;
  title?: string;
  location?: string;
  note?: string;
  priority?: Priority;
  attachments?: AttachmentMeta[];
}

/* 新增/写入时不含 id 的输入类型 */
export type ScheduleInput = Omit<ScheduleEvent, "id">;
export type TodoInput = Omit<TodoItem, "id">;
export type TxnInput = Omit<Txn, "id">;
export type AccountInput = Omit<Account, "id">;
export type RecordInput = ScheduleInput | TodoInput | TxnInput;

export const EXP_CATS = ["吃饭", "交通", "购物", "娱乐", "房租", "看病", "学习", "其他"];
export const INC_CATS = ["工资", "奖金", "兼职", "理财"];
export const ACCOUNTS = ["现金", "借记卡", "信用卡", "微信", "支付宝"];

export function todayStr(): string {
  const d = new Date();
  return fmtDate(d);
}
export function fmtDate(d: Date): string {
  const p = (n: number) => (n < 10 ? "0" : "") + n;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function parseDate(s: string): Date {
  const p = (s || "").slice(0, 10).split("-");
  return new Date(+p[0], +p[1] - 1, +p[2]);
}
export function addDays(s: string, n: number): string {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return fmtDate(d);
}
export function monthStr(): string {
  return todayStr().slice(0, 7);
}
export function fmtCn(s: string): string {
  if (!s) return "";
  const d = parseDate(s);
  const w = ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
  return `${d.getMonth() + 1}月${d.getDate()}日 周${w}`;
}
export function money(n: number): string {
  return "¥" + (n || 0).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
