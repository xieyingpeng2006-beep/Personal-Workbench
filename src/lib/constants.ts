import type { ViewKey } from "./types";

export const APP_NAME = "时弦 Hourchord";
export const APP_ICON_PATH = "/hourchord.png";

export const LS_KEY = "wb_tauri_workbench_v1";

export function newId(): string {
  return "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export const VIEW_TITLES: Record<ViewKey, string> = {
  today: "今日", schedule: "日程", timeline: "24h时间安排", todo: "待办", finance: "资金", journal: "日记", plan: "任务中心", review: "复盘", agent: "Agent", settings: "设置", usage: "用量中心",
};

export const FEATURE_ICONS = {
  music: "music",
  usage: "chart",
  review: "review",
} as const;

export const NAV: { key: ViewKey; icon: string }[] = [
  { key: "today", icon: "today" },
  { key: "schedule", icon: "cal" },
  { key: "timeline", icon: "clock" },
  { key: "todo", icon: "check" },
  { key: "finance", icon: "wallet" },
  { key: "journal", icon: "book" },
  { key: "plan", icon: "plan" },
  { key: "review", icon: FEATURE_ICONS.review },
  { key: "agent", icon: "chat" },
  { key: "usage", icon: FEATURE_ICONS.usage },
  { key: "settings", icon: "gear" },
];

/* 悬浮岛侧边栏多级分组（Word APP3 · 需求2）：可折叠父级 + 独立项 */
/* 悬浮岛侧边栏多级分组（Word APP3 需求2 / APP7 需求1-2）：
   复盘并入工作台；启动默认只展开 defaultOpen 的组 */
export const NAV_GROUPS: { label: string; icon: string; items: ViewKey[]; defaultOpen?: boolean }[] = [
  { label: "工作台", icon: "today", items: ["today", "schedule", "timeline", "todo", "finance", "journal", "plan", "review"], defaultOpen: true },
  { label: "常用应用", icon: "star", items: [], defaultOpen: true },
  { label: "应用", icon: "folder", items: [] },
];

/* 独立按键（不分组，Word APP7 需求1） */
export const NAV_STANDALONE: { key: ViewKey; icon: string }[] = [
  { key: "agent", icon: "chat" },
  { key: "usage", icon: FEATURE_ICONS.usage },
  { key: "settings", icon: "gear" },
];

export type OpenModal = (type: "schedule" | "todo" | "txn", id?: string, parentId?: string) => void;
