import type { AgentOptions } from "./agentModels";
import type { ToolDef } from "./tools";

export type WebMode = "search" | "read";
export type ResearchOptions = { mode: WebMode; title?: boolean };
export type WebReference = { url: string; title: string };
export type ResearchReply = { content: string; annotations?: unknown; server_tool_calls?: unknown; usage_warning?: string };
export const supportsResearch = (options: AgentOptions) =>
  (!options.provider || options.provider === "deepseek") && options.model === "deepseek-flash";

export const asksToStayOffline = (text: string) =>
  /(?:不要|无需|不用|禁止|别)\s*(?:联网|打开|阅读|访问|抓取)|\b(?:do not|don't)\s+(?:browse|open|fetch|visit)\b/i.test(text);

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
