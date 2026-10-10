import { DEFAULT_APPS, type AppEntry } from "./apps";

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
export function categoryIcon(category: string): string {
  const key = category.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(CATEGORY_ICONS, key) ? CATEGORY_ICONS[key] : "apps";
}
export function applicationIcon(app: AppEntry): string {
  // Edited/replaced built-ins must not inherit another application's identity.
  const original = DEFAULT_APPS.find(entry => entry.id === app.id);
  if (original) return original.name === app.name && original.target === app.target
    ? BUILTIN_ICONS[app.id] ?? categoryIcon(app.category) : categoryIcon(app.category);
  const names: Record<string, string> = {
    "爱奇艺":"iqiyi", "iqiyi":"iqiyi", "优酷":"youku", "youku":"youku", "腾讯视频":"tencent",
    "哔哩哔哩":"bilibili", "bilibili":"bilibili", "网易云音乐":"netease", "qq音乐":"qqmusic",
    "酷狗音乐":"kugou", "chatgpt":"chatgpt", "deepseek":"deepseek", "kimi":"kimi", "豆包":"doubao",
  };
  const brand = names[app.name.trim().toLowerCase()];
  return typeof brand === "string" ? brand : categoryIcon(app.category);
}
