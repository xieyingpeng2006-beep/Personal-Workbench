/* 侧边栏「应用」启动器数据（Word APP3 · 需求3）：分类 + 子项，均可自定义增删 */
import { validAppIcon } from "./appIconUpload";
import { invoke } from "@tauri-apps/api/core";
import Pinyin from "tiny-pinyin";

/** Windows' Copy as path includes surrounding quotes; keep one canonical target. */
export function normalizeAppTarget(value: string): string {
  const target = value.trim();
  return ((target.startsWith('"') && target.endsWith('"')) || (target.startsWith("'") && target.endsWith("'")))
    ? target.slice(1, -1).trim() : target;
}

export interface AppEntry {
  id: string;
  name: string;
  category: string;
  target: string; // http(s) 链接 或 本地 exe/快捷方式路径，launch_app 自动识别
  note?: string;  // 备注（Word APP4 需求1：子项可编辑备注等）
  star?: boolean; // 常用星标（Word APP7 需求1：常用应用组）
  favoriteOrder?: number; // 常用列表独立顺序，缺省按中文拼音/英文名称排列
  appOrder?: number; // 分类内手动顺序；缺省按中文拼音/英文名称排列
  iconData?: string; // 用户上传并缩小后的 PNG，随应用偏好保存
  autoIconData?: string; // 从官网/本地程序获取并缩小后的PNG
  autoIconTarget?: string; // 自动图标对应的启动目标，避免编辑后串图
}

const APPS_KEY = "wb_apps";

function readAppArray(raw: string): AppEntry[] {
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value)) throw Error("应用列表格式无效");
  const ids = new Set<string>();
  for (const app of value) {
    if (!app || [app.id, app.name, app.category, app.target].some(field => typeof field !== "string" || !field.trim()) || ids.has(app.id)) throw Error("应用条目格式无效");
    ids.add(app.id);
  }
  return value;
}

export const DEFAULT_APPS: AppEntry[] = [
  { id: "d1", name: "爱奇艺", category: "影视", target: "https://www.iqiyi.com" },
  { id: "d2", name: "优酷", category: "影视", target: "https://www.youku.com" },
  { id: "d3", name: "腾讯视频", category: "影视", target: "https://v.qq.com" },
  { id: "d4", name: "哔哩哔哩", category: "影视", target: "https://www.bilibili.com" },
  { id: "d5", name: "网易云音乐", category: "音乐", target: "https://music.163.com" },
  { id: "d6", name: "QQ音乐", category: "音乐", target: "https://y.qq.com" },
  { id: "d7", name: "酷狗音乐", category: "音乐", target: "https://www.kugou.com" },
  { id: "d8", name: "DeepSeek", category: "AI", target: "https://chat.deepseek.com" },
  { id: "d9", name: "ChatGPT", category: "AI", target: "https://chatgpt.com" },
  { id: "d10", name: "Kimi", category: "AI", target: "https://kimi.moonshot.cn" },
  { id: "d11", name: "豆包", category: "AI", target: "https://www.doubao.com" },
];

export function installedAppName(app: AppEntry): string | undefined {
  return DEFAULT_APPS.some(item => item.id === app.id && item.target === normalizeAppTarget(app.target) && item.name === app.name)
    ? app.name : undefined;
}

export function launchCatalogApp(app: AppEntry) {
  return invoke<void>("launch_app", { target: app.target, localName: installedAppName(app) ?? null });
}

export function loadApps(): AppEntry[] {
  try {
    const raw = localStorage.getItem(APPS_KEY);
    if (raw) {
      const arr = readAppArray(raw);
      return arr.map((a) => ({ ...a, note: typeof a.note === "string" ? a.note : "", star: !!a.star, iconData: validAppIcon(a.iconData) ? a.iconData : undefined,
          autoIconData: validAppIcon(a.autoIconData) ? a.autoIconData : undefined, autoIconTarget: typeof a.autoIconTarget === "string" ? a.autoIconTarget : undefined }));
    }
  } catch { /* ignore */ }
  return [...DEFAULT_APPS];
}

export function saveApps(list: AppEntry[]): void {
  const next = JSON.stringify(list);
  readAppArray(next);
  const previous = localStorage.getItem(APPS_KEY);
  if (previous !== null) {
    try { readAppArray(previous); }
    catch { localStorage.setItem("wb_apps_recovery", previous); }
  }
  localStorage.setItem(APPS_KEY, next);
}

/** 分类列表（按首次出现顺序） */
export function appCategories(list: AppEntry[]): string[] {
  const out: string[] = [];
  list.forEach((a) => { if (!out.includes(a.category)) out.push(a.category); });
  return out;
}

export type AppSortScope = { category: string } | "favorites";

const appNames = new Intl.Collator("zh-CN", { sensitivity: "base", numeric: true });
const nameKeys = new Map<string, string>();
function nameKey(name: string): string {
  const cached = nameKeys.get(name);
  if (cached !== undefined) return cached;
  // A Chinese collator alone puts all Hanzi before Latin, instead of mixing A-Z initials.
  const key = Pinyin.convertToPinyin(name.trim(), "", true);
  if (nameKeys.size >= 512) nameKeys.clear();
  nameKeys.set(name, key);
  return key;
}
function sortApps(list: AppEntry[], field: "appOrder" | "favoriteOrder"): AppEntry[] {
  const rank = (app: AppEntry) => Number.isFinite(app[field]) ? app[field]! : Infinity;
  return list.sort((a, b) => (rank(a) - rank(b)) || appNames.compare(nameKey(a.name), nameKey(b.name)) || appNames.compare(a.name, b.name));
}
export function favoriteApps(list: AppEntry[]): AppEntry[] {
  return sortApps(list.filter(app => app.star), "favoriteOrder");
}
export function categoryApps(list: AppEntry[], category: string): AppEntry[] {
  return sortApps(list.filter(app => app.category === category), "appOrder");
}

/** Only permute slots belonging to this category; category order and other apps stay put. */
export function reorderApps(list: AppEntry[], id: string, overId: string, scope: AppSortScope): AppEntry[] {
  const scoped = scope === "favorites" ? favoriteApps(list) : categoryApps(list, scope.category);
  const from = scoped.findIndex(app => app.id === id), to = scoped.findIndex(app => app.id === overId);
  if (from < 0 || to < 0 || from === to) return list;
  const [moved] = scoped.splice(from, 1);
  scoped.splice(to, 0, moved);
  if (scope === "favorites") {
    const ranks = new Map(scoped.map((app, index) => [app.id, index]));
    return list.map(app => ranks.has(app.id) ? { ...app, favoriteOrder: ranks.get(app.id) } : app);
  }
  let index = 0;
  return list.map(app => app.category === scope.category ? { ...scoped[index], appOrder: index++ } : app);
}
