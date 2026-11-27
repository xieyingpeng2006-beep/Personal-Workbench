import { invoke } from "@tauri-apps/api/core";
import { DEFAULT_APPS, installedAppName, normalizeAppTarget, type AppEntry } from "./apps";
import { validAppIcon } from "./appIconUpload";

const BUILTIN_ICONS: Record<string, string> = {
  d1: "iqiyi", d2: "youku", d3: "tencent", d4: "bilibili",
  d5: "netease", d6: "qqmusic", d7: "kugou",
  d8: "deepseek", d9: "chatgpt", d10: "kimi", d11: "doubao",
};
const CATEGORY_ICONS: Record<string, string> = {
  影视: "film", 视频: "film", 音乐: "music", AI: "ai",
  开发: "code", 编程: "code", 办公: "briefcase", 工作: "briefcase",
  游戏: "game", 阅读: "book", 学习: "book", 工具: "gear", 网站: "globe",
};
const installedSites = new Map(DEFAULT_APPS.map(app => [
  new URL(app.target).hostname.replace(/^www\./, ""),
  { name: app.name, icon: BUILTIN_ICONS[app.id] },
]));
installedSites.set("workbuddy.cn", { name: "WorkBuddy", icon: "" });
installedSites.set("workbuddy.ai", { name: "WorkBuddy", icon: "" });

function knownWebsite(target: string) {
  try {
    const url = new URL(normalizeAppTarget(target));
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.port) {
      return installedSites.get(url.hostname.replace(/^www\./, ""));
    }
  } catch { /* Local paths are not websites. */ }
}

export function categoryIcon(category: string): string {
  const key = category.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(CATEGORY_ICONS, key) ? CATEGORY_ICONS[key] : "apps";
}
export function applicationIcon(app: AppEntry): string {
  // Edited/replaced built-ins must not inherit another application's identity.
  const original = DEFAULT_APPS.find(entry => entry.id === app.id);
  if (original) return original.name === app.name && original.target === app.target
    ? BUILTIN_ICONS[app.id] ?? categoryIcon(app.category) : categoryIcon(app.category);
  return knownWebsite(app.target)?.icon || categoryIcon(app.category);
}

const lookups = new Map<string, { expires: number; result: Promise<string | null> }>();
const pending: (() => void)[] = [];
let active = 0;

function startIconLookups() {
  while (active < 3 && pending.length) {
    active++;
    pending.shift()!();
  }
}

export function lookupAppIcon(target: string, localName?: string, refresh = false): Promise<string | null> {
  const key = JSON.stringify([target, localName]);
  const cached = lookups.get(key);
  if (!refresh && cached && cached.expires > Date.now()) return cached.result;

  const entry = {
    expires: Infinity,
    result: new Promise<string | null>((resolve, reject) => {
      pending.push(() => {
        // This can be the same app in a favorite row, a category and the editor.
        void Promise.resolve()
          .then(() => invoke<string | null>("application_icon", localName ? { target, localName } : { target }))
          .then(data => validAppIcon(data) ? data : null)
          .then(data => {
            entry.expires = Date.now() + (data ? 30 * 60_000 : 60_000);
            resolve(data);
          }, error => {
            entry.expires = Date.now() + 15_000;
            reject(error);
          })
          .finally(() => {
            active--;
            startIconLookups();
          });
      });
    }),
  };
  if (lookups.size >= 128) lookups.delete(lookups.keys().next().value!);
  lookups.set(key, entry);
  startIconLookups();
  return entry.result;
}

export function appIconLookup(app: AppEntry) {
  const target = normalizeAppTarget(app.target);
  return { target, localName: installedAppName(app) ?? knownWebsite(target)?.name };
}
