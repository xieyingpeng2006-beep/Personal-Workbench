/* ============================================================
 * 日历数据层：公历节日/纪念日、农历节日、节气、法定节假日与调休
 * 说明：农历日逐日显示需要完整农历表，此处仅收录可靠的节日/节气
 *       标签数据；法定调休按年维护，每年国务院公布后更新 OFFICIAL_DAYS。
 * ============================================================ */

/** 公历固定节日 / 纪念日（MM-DD → 名称） */
export const SOLAR_FESTIVALS: Record<string, string> = {
  "01-01": "元旦",
  "02-14": "情人节",
  "03-08": "妇女节",
  "03-12": "植树节",
  "04-01": "愚人节",
  "05-01": "劳动节",
  "05-04": "青年节",
  "06-01": "儿童节",
  "07-01": "建党节",
  "08-01": "建军节",
  "09-10": "教师节",
  "09-30": "烈士纪念日",
  "10-01": "国庆节",
  "10-25": "抗美援朝纪念日",
  "10-31": "万圣夜",
  "12-13": "国家公祭日",
  "12-24": "平安夜",
  "12-25": "圣诞节",
};

/** 农历节日（近年预计算，YYYY-MM-DD → 名称） */
export const LUNAR_FESTIVALS: Record<string, string> = {
  "2025-01-29": "春节", "2025-02-12": "元宵节", "2025-05-31": "端午节",
  "2025-08-29": "七夕", "2025-10-06": "中秋节", "2025-10-29": "重阳节",
  "2026-02-17": "春节", "2026-03-03": "元宵节", "2026-06-19": "端午节",
  "2026-08-19": "七夕", "2026-09-25": "中秋节", "2026-10-18": "重阳节",
  "2027-02-06": "春节", "2027-02-20": "元宵节", "2027-06-09": "端午节",
  "2027-08-08": "七夕", "2027-09-15": "中秋节", "2027-10-08": "重阳节",
  "2028-01-26": "春节", "2028-02-09": "元宵节", "2028-05-28": "端午节",
  "2028-08-26": "七夕", "2028-10-03": "中秋节", "2028-10-26": "重阳节",
};

/** 二十四节气（近似固定公历日期，±1 天，MM-DD → 名称） */
export const SOLAR_TERMS: Record<string, string> = {
  "01-05": "小寒", "01-20": "大寒", "02-04": "立春", "02-19": "雨水",
  "03-06": "惊蛰", "03-21": "春分", "04-05": "清明", "04-20": "谷雨",
  "05-06": "立夏", "05-21": "小满", "06-06": "芒种", "06-21": "夏至",
  "07-07": "小暑", "07-23": "大暑", "08-08": "立秋", "08-23": "处暑",
  "09-08": "白露", "09-23": "秋分", "10-08": "寒露", "10-24": "霜降",
  "11-07": "立冬", "11-22": "小雪", "12-07": "大雪", "12-22": "冬至",
};

export interface OfficialDay { name: string; off: boolean }

/** 法定节假日（off=true 休）与调休上班日（off=false 班）——按年维护，可编辑 */
export const OFFICIAL_DAYS: Record<string, OfficialDay> = buildOfficial();

function rng(y: number, m: number, d1: number, d2: number, name: string, off: boolean, out: Record<string, OfficialDay>) {
  for (let d = d1; d <= d2; d++) out[`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`] = { name, off };
}

function buildOfficial(): Record<string, OfficialDay> {
  const o: Record<string, OfficialDay> = {};
  /* ---- 2025（官方已公布） ---- */
  rng(2025, 1, 1, 1, "元旦", true, o);
  rng(2025, 1, 28, 28, "除夕", true, o);
  rng(2025, 1, 29, 29, "春节", true, o);
  rng(2025, 1, 30, 30, "春节", true, o);
  rng(2025, 1, 31, 31, "春节", true, o);
  rng(2025, 2, 1, 4, "春节", true, o);
  o["2025-01-26"] = { name: "春节调休", off: false };
  o["2025-02-08"] = { name: "春节调休", off: false };
  rng(2025, 4, 4, 6, "清明节", true, o);
  rng(2025, 5, 1, 5, "劳动节", true, o);
  o["2025-04-27"] = { name: "劳动节调休", off: false };
  rng(2025, 5, 31, 31, "端午节", true, o);
  rng(2025, 6, 1, 2, "端午节", true, o);
  rng(2025, 10, 1, 8, "国庆节·中秋", true, o);
  o["2025-09-28"] = { name: "国庆调休", off: false };
  o["2025-10-11"] = { name: "国庆调休", off: false };
  /* ---- 2026（国庆档已按参考确认；其余节日名由节日表显示，休班待官方公布后补） ---- */
  rng(2026, 1, 1, 1, "元旦", true, o);
  rng(2026, 10, 1, 7, "国庆节", true, o);
  o["2026-10-10"] = { name: "国庆调休", off: false };
  return o;
}

/** 用户自定义纪念日（localStorage 持久化） */
export interface Anniversary {
  id: string;
  name: string;
  date: string;       // MM-DD（每年重复）
  remindDays: number; // 提前 N 天提醒
}

const ANN_KEY = "wb_anniversaries";

export function loadAnniversaries(): Anniversary[] {
  try {
    const raw = localStorage.getItem(ANN_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr.filter((a) => a && a.name && a.date);
    }
  } catch { /* ignore */ }
  return [];
}

export function saveAnniversaries(list: Anniversary[]): void {
  localStorage.setItem(ANN_KEY, JSON.stringify(list));
}

/** 某日期的纪念日命中（含周年重复）：返回 [纪念日, 距今天数] */
export function anniversariesOn(list: Anniversary[], ds: string): Anniversary[] {
  const md = ds.slice(5);
  return list.filter((a) => a.date === md);
}

/** 距离纪念日还有几天（下一次周年，基于今天） */
export function daysToAnniversary(a: Anniversary, today: string): number {
  const t = new Date(today + "T00:00:00");
  const [mm, dd] = a.date.split("-").map(Number);
  let next = new Date(t.getFullYear(), mm - 1, dd);
  if (next < t) next = new Date(t.getFullYear() + 1, mm - 1, dd);
  return Math.round((next.getTime() - t.getTime()) / 86400000);
}

/**
 * 某日期的展示标签（优先级：法定/调休名 > 公历节日 > 农历节日 > 节气 > 自定义纪念日）
 * 返回 kind：official(红) / festival(红) / term(绿) / anniversary(紫粉)
 */
export function dayLabel(ds: string, anns: Anniversary[]): { text: string; kind: "official" | "festival" | "term" | "anniversary" } | null {
  const md = ds.slice(5);
  const off = OFFICIAL_DAYS[ds];
  if (off && off.off && off.name !== "调休") return { text: off.name.replace("·中秋", ""), kind: "official" };
  if (SOLAR_FESTIVALS[md]) return { text: SOLAR_FESTIVALS[md], kind: "festival" };
  if (LUNAR_FESTIVALS[ds]) return { text: LUNAR_FESTIVALS[ds], kind: "festival" };
  if (SOLAR_TERMS[md]) return { text: SOLAR_TERMS[md], kind: "term" };
  const ann = anniversariesOn(anns, ds)[0];
  if (ann) return { text: ann.name, kind: "anniversary" };
  return null;
}

const HEAVENLY_STEMS = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
const EARTHLY_BRANCHES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
const ZODIAC_ANIMALS = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"];
const LUNAR_DAYS = [
  "", "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];
const LUNAR_MONTHS = ["", "正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];

export interface ChineseLunarDetail {
  relativeLabel: string;
  lunarDateText: string;
  ganZhiYear: string;
  summary: string;
}

export function formatRelativeDayLabel(ds: string, today: string): string {
  const target = new Date(ds + "T00:00:00");
  const base = new Date(today + "T00:00:00");
  const diff = Math.round((target.getTime() - base.getTime()) / 86_400_000);
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  if (diff === 2) return "后天";
  if (diff === -1) return "昨天";
  if (diff === -2) return "前天";
  return diff > 0 ? `${diff}天后` : `${Math.abs(diff)}天前`;
}

export function chineseLunarInfo(ds: string, today: string): ChineseLunarDetail {
  const relativeLabel = formatRelativeDayLabel(ds, today);
  const date = new Date(ds + "T12:00:00");
  try {
    const parts = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).formatToParts(date);
    const yearRaw = parts.find(p => p.type === "year" || (p.type as string) === "relatedYear")?.value ?? "";
    const monthRaw = parts.find(p => p.type === "month")?.value ?? "";
    const dayNum = Number(parts.find(p => p.type === "day")?.value ?? "");
    const dayText = Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 30 ? LUNAR_DAYS[dayNum] : (parts.find(p => p.type === "day")?.value ?? "");
    const monthNum = Number(monthRaw.replace(/\D/g, ""));
    const isLeap = monthRaw.includes("闰");
    const monthText = /月$/.test(monthRaw)
      ? monthRaw
      : Number.isFinite(monthNum) && monthNum >= 1 && monthNum <= 12
        ? (isLeap ? "闰" : "") + LUNAR_MONTHS[monthNum]
        : monthRaw;
    const lunarYearNum = Number(yearRaw.replace(/\D/g, "")) || date.getFullYear();
    const stem = HEAVENLY_STEMS[((lunarYearNum - 4) % 10 + 10) % 10];
    const branchIndex = ((lunarYearNum - 4) % 12 + 12) % 12;
    const ganZhiYear = `${stem}${EARTHLY_BRANCHES[branchIndex]}年[${ZODIAC_ANIMALS[branchIndex]}]`;
    const lunarDateText = `${monthText}${dayText}`;
    return {
      relativeLabel,
      lunarDateText,
      ganZhiYear,
      summary: [relativeLabel, lunarDateText, ganZhiYear].filter(Boolean).join(" · "),
    };
  } catch {
    return { relativeLabel, lunarDateText: "", ganZhiYear: "", summary: relativeLabel };
  }
}
