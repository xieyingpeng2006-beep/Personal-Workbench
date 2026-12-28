import type { AgentOptions } from "./agentModels";
import type { ToolDef } from "./tools";
import { fmtDate } from "./types";
import { normalizeDate } from "./validation";

export type WebMode = "search" | "read";
export type ResearchOptions = { mode: WebMode; title?: boolean };
export type WebReference = { url: string; title: string };
export type ResearchReply = { content: string; annotations?: unknown; server_tool_calls?: unknown; usage_warning?: string };
export const supportsResearch = (options: AgentOptions) =>
  (!options.provider || options.provider === "deepseek") && options.model === "deepseek-flash";

export function deviceDateContext(now = new Date()) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `设备日期 ${fmtDate(now)}，设备时区 ${zone}，当前 UTC 时刻 ${now.toISOString()}`;
}

export function researchDateGuidance(now = new Date()) {
  return `${deviceDateContext(now)}。查询“今天”“明天”等时，按查询地点的时区换算目标日期，无指定地点时用设备时区。` +
    "搜索词写明目标日期（YYYY-MM-DD），回答也注明这一天。核对来源内容适用的日期，区分页面发布日期与天气预报等数据的有效日期。" +
    "旧结果只能作为历史资料，日期无法核实就说明该信息暂无法确认。";
}

type WeatherDate = { dates: Set<string>; asOf: Date };

export function weatherDate(question: string, now = new Date()): WeatherDate | undefined {
  if (!/天气|气温|降雨|下雨|下雪|最高温|最低温|\b(?:weather|forecast|temperature|rain|snow)\b/iu.test(question)) return;
  const days = [...question.matchAll(/今天|今日|现在|实时|明天|明日|昨天|昨日|后天|\b(?:today|tomorrow|yesterday|right now|currently)\b/giu)];
  const day = days[days.length - 1]?.[0].toLowerCase();
  if (!day) {
    const explicit = mentionedDates(question, new Set([fmtDate(now)]));
    return explicit.length ? { dates: new Set(explicit), asOf: now } : undefined;
  }
  const offset = /明|tomorrow/u.test(day) ? 1 : /昨|yesterday/u.test(day) ? -1 : day === "后天" ? 2 : 0;
  const utcDateForOffset = (hours: number) => new Date(now.getTime() + (hours + offset * 24) * 3_600_000).toISOString().slice(0, 10);
  // The provider resolves the place. Around midnight, its calendar date can differ from the device's.
  const first = utcDateForOffset(-12);
  const last = utcDateForOffset(14);
  const dates = new Set([first, last, utcDateForOffset(0)]);
  const device = new Date(now);
  device.setDate(device.getDate() + offset);
  dates.add(fmtDate(device));
  return { dates, asOf: now };
}

function mentionedDates(text: string, expected: Set<string>): string[] {
  const dates: string[] = [];
  for (const match of text.matchAll(/(?<!\d)(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]|(?<!\d)(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/gu)) {
    const month = match[2] ?? match[5], day = match[3] ?? match[6];
    const year = match[1] ?? match[4];
    // A date without a year is compared against the possible local dates, including New Year's Day.
    for (const candidateYear of year ? [year] : new Set([...expected].map(date => date.slice(0, 4)))) {
      try { dates.push(normalizeDate(`${candidateYear}-${month}-${day}`)); } catch { /* Invalid calendar date. */ }
    }
  }
  return dates;
}

export function verifiedWeatherReply(text: string, sources: WebReference[], expected: WeatherDate) {
  const relevant = (value: string) => {
    const dates = mentionedDates(value, expected.dates);
    return { dated: dates.length > 0, matches: dates.some(date => expected.dates.has(date)) };
  };
  const checks = sources.map(source => ({ source, ...relevant(source.title) }));
  if (checks.some(check => check.dated) && !checks.some(check => check.matches)) return;
  const currentSources = checks.filter(check => !check.dated || check.matches).map(check => check.source);
  if (!relevant(text).matches || !currentSources.length) return;
  return currentSources;
}

export const asksToStayOffline = (text: string) =>
  /(?:不要|无需|不用|禁止|别)\s*(?:联网|打开|阅读|访问|抓取|读网[页站]|搜索网[页络])|仅本地|只用本地|离线回答|\b(?:do not|don't)\s+(?:browse|open|fetch|visit|search the web)\b/i.test(text);

export function publicLinks(text: string) {
  const links = new Set<string>();
  if (asksToStayOffline(text)) return [];
  for (const item of text.match(/https?:\/\/[^\s<>"'，。；、！？）】》]+/gi) ?? []) {
    try {
      const url = new URL(item.replace(/[),.;!?]+$/, ""));
      const host = url.hostname.toLowerCase();
      if (url.username || url.password || !host.includes(".") || /^\d+(?:\.\d+){3}$/.test(host)
        || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host) || url.href.length > 800) continue;
      links.add(url.href);
      if (links.size === 4) break;
    } catch { /* A malformed link is ordinary text. */ }
  }
  return [...links];
}
export const RESEARCH_TOOL: ToolDef = {
  type: "function",
  function: {
    name: "research_web",
    description: "用户要求查公开资料、核实最新事实或阅读给出的公开链接时，用 DeepSeek 联网研究并返回真实来源，可继续制作 Work 产物。query 仅传公开检索所需内容，勿传凭据、会话内部信息或私密文件内容。read 用于给定链接，search 用于搜集资料。",
    parameters: { type: "object", properties: { query: { type: "string", maxLength: 4000 }, mode: { enum: ["search", "read"], type: "string" } }, required: ["query", "mode"], additionalProperties: false },
  },
};

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

export function researchReferences(reply: Pick<ResearchReply, "annotations" | "server_tool_calls">): WebReference[] {
  const result = new Map<string, WebReference>();
  const add = (value: unknown) => {
    const { url, title } = object(value);
    if (result.size >= 12 || typeof url !== "string" || url.length > 2048) return;
    try {
      const href = new URL(url);
      if (!["https:", "http:"].includes(href.protocol) || href.username || href.password || result.has(href.href)) return;
      result.set(href.href, { url: href.href, title: typeof title === "string" && title.trim() ? title.trim().slice(0, 180) : href.hostname });
    } catch { /* The source is display data, never interpreted as markup. */ }
  };
  for (const item of array(reply.annotations)) {
    const annotation = object(item);
    if (annotation.type === "url_citation") add(annotation.url_citation);
  }
  for (const step of array(reply.server_tool_calls)) {
    for (const item of array(object(step).calls)) {
      const call = object(item);
      if (call.status !== "completed") continue;
      add(call.page);
      for (const source of array(call.sources)) if (object(source).type === "url") add(source);
    }
  }
  return [...result.values()];
}
