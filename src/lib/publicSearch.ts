import type { AgentOptions } from "./agentModels";
import { asksToStayOffline, publicLinks, type WebReference } from "./agentResearch";
export type PublicResult = {
  text: string;
  provider: string;
  sources: WebReference[];
  engine?: string;
  requestedEngine?: string;
  fallbackReason?: string;
};
export function hostedSearch(o: AgentOptions) {
  return (
    (o.provider === "qwen" && /^qwen(?:-plus|-max|-turbo|3(?:[.-][0-7])?-)/i.test(o.model)) ||
    (o.provider === "glm" && /^glm-[45]/i.test(o.model)) ||
    (o.provider === "openai" && /^gpt-5-search-api$/i.test(o.model))
  );
}

/** 本轮是否走模型内置联网、发送范围说明与不可用时的回退原因。 */
export function resolveWebSearchRoute(input: {
  source: "auto" | "public" | "hosted";
  searchRequested: boolean;
  hostedCapable: boolean;
  hostedConnected: boolean;
  online: boolean;
}) {
  const hostedReady = input.hostedCapable && input.hostedConnected && input.online;
  if (!input.searchRequested) return { route: "none" as const, hostedReady, fallbackReason: "" };
  if (input.source === "public") {
    return { route: "public" as const, hostedReady, fallbackReason: "" };
  }
  if (hostedReady) return { route: "hosted" as const, hostedReady, fallbackReason: "" };
  if (!input.online) {
    return { route: "public" as const, hostedReady, fallbackReason: "当前离线：模型联网不可用，将尝试公共检索（可能同样不可用）" };
  }
  return {
    route: "public" as const,
    hostedReady,
    fallbackReason: input.hostedCapable
      ? "当前模型未连接或凭据缺失：模型联网不可用，已回退公共搜索"
      : "当前模型不支持服务端联网：已回退公共搜索",
  };
}
export function publicQuery(text: string, enabled: boolean, hosted: boolean, offline: boolean) {
  if (offline || asksToStayOffline(text) || /仅本地|只用本地|不要上网|离线回答/.test(text)) return;
  const explicit = text.match(/^(?:公共搜索|网页搜索|搜索网页|读取网页|\/search|\/read)[：:\s]+(.+)$/i);
  const links = publicLinks(text);
  if (!explicit && !(enabled && !hosted) && !(enabled && links.length)) return;
  if (/https?:\/\//i.test(text)) return { mode: "read", query: links[0] ?? "" };
  return { mode: "search", query: (explicit?.[1] ?? text).trim() };
}

/** The user explicitly asked for the public search route (公共搜索 关键词 / /search 关键词). */
export function explicitPublicSearch(text: string): boolean {
  return /^(?:公共搜索|网页搜索|搜索网页|读取网页|\/search|\/read)[：:\s]+/i.test(text);
}

export const PUBLIC_ONLY_CONTEXT_NOTICE = "仅公共检索只发送查询词。请移除附件、引用或简报，或明确切换到模型联网。草稿已保留。";

/** 仅公共模式（含自动回退 public）因上下文被阻断时的唯一提示入口，必须保留真实回退原因。 */
export function publicOnlyContextNotice(fallbackReason?: string, extra?: string): string {
  const base = fallbackReason ? `${fallbackReason}。${PUBLIC_ONLY_CONTEXT_NOTICE}` : PUBLIC_ONLY_CONTEXT_NOTICE;
  return extra ? `${base}${extra}` : base;
}
