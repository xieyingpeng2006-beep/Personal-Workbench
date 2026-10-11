/* 侧边栏「应用」启动器数据（Word APP3 · 需求3）：分类 + 子项，均可自定义增删 */
import { validAppIcon } from "./appIconUpload";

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
  iconData?: string; // 用户上传并缩小后的 PNG，随应用偏好保存
  autoIconData?: string; // 从官网/本地程序获取并缩小后的PNG
  autoIconTarget?: string; // 自动图标对应的启动目标，避免编辑后串图
}

const APPS_KEY = "wb_apps";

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

export function loadApps(): AppEntry[] {
  try {
    const raw = localStorage.getItem(APPS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length) {
        return arr.filter((a) => a && a.name && a.target).map((a) => ({ ...a, note: a.note || "", star: !!a.star, iconData: validAppIcon(a.iconData) ? a.iconData : undefined,
          autoIconData: validAppIcon(a.autoIconData) ? a.autoIconData : undefined, autoIconTarget: typeof a.autoIconTarget === "string" ? a.autoIconTarget : undefined }));
      }
    }
  } catch { /* ignore */ }
  return [...DEFAULT_APPS];
}

export function saveApps(list: AppEntry[]): void {
  localStorage.setItem(APPS_KEY, JSON.stringify(list));
}

/** 分类列表（按首次出现顺序） */
export function appCategories(list: AppEntry[]): string[] {
  const out: string[] = [];
  list.forEach((a) => { if (!out.includes(a.category)) out.push(a.category); });
  return out;
}
