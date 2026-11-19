import { useSyncExternalStore } from "react";

export const customProtocolLabels = {
  chat_completions: "OpenAI Chat Completions",
  responses: "OpenAI Responses",
  messages: "Anthropic Messages",
} as const;
export type CustomProtocol = keyof typeof customProtocolLabels;
export function customProtocol(value: unknown): CustomProtocol {
  return value === "responses" || value === "messages" ? value : "chat_completions";
}

export const AGENT_PROVIDERS = [
  { id: "deepseek", model: "deepseek-flash" },
  { id: "kimi", model: "kimi-k3.1-pro" },
  { id: "glm", model: "glm-5.3-flash" },
  { id: "qwen", model: "qwen3.8-flash" },
  { id: "custom", model: "" },
  { id: "codex", model: "gpt-6.1-sol" },
  { id: "grok", model: "grok-4.7" },
  { id: "openai", model: "gpt-5.4-mini" },
  { id: "xai", model: "grok-4.7" },
  { id: "gemini", model: "gemini-3.8-flash" },
] as const;
export type AgentProvider = typeof AGENT_PROVIDERS[number]["id"];
export function isAgentProvider(value: unknown): value is AgentProvider {
  return AGENT_PROVIDERS.some(p => p.id === value);
}
export type CliAgentProvider = "codex" | "grok";
export type CliCredentialProvider = CliAgentProvider | "grok-cursor";
export function isCliAgentProvider(value: unknown): value is CliAgentProvider {
  return value === "codex" || value === "grok";
}
export const providerAccountNames: Record<AgentProvider, string> = {
  deepseek: "深度求索DeepSeek",
  kimi: "月之暗面Kimi",
  glm: "智谱GLM",
  qwen: "千问Qwen",
  custom: "第三方 API",
  codex: "ChatGPT",
  grok: "Grok",
  openai: "ChatGPT API",
  xai: "Grok API",
  gemini: "Gemini",
};
export const providerName = (id: AgentProvider = "deepseek") => providerAccountNames[id];

export function apiCredentialProvider(id: AgentProvider): Exclude<AgentProvider, CliAgentProvider> {
  if (id === "codex") return "openai";
  if (id === "grok") return "xai";
  return id;
}

export function subscriptionProvider(id: AgentProvider): AgentProvider {
  if (id === "openai") return "codex";
  if (id === "xai") return "grok";
  return id;
}

type AgentAccess = "subscription" | "api";
const ACCESS_KEY = "wb_agent_access_v1";
const ACCESS_EVENT = "wb-agent-access-changed";
const accessSnapshot = () => {
  try { return localStorage.getItem(ACCESS_KEY) ?? "{}"; } catch { return "{}"; }
};
function subscribeAccess(listener: () => void) {
  window.addEventListener(ACCESS_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(ACCESS_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
export function useAgentAccess(): Record<CliAgentProvider, AgentAccess> {
  const raw = useSyncExternalStore(subscribeAccess, accessSnapshot);
  try {
    const data = JSON.parse(raw);
    return { codex: data?.codex === "api" ? "api" : "subscription", grok: data?.grok === "api" ? "api" : "subscription" };
  } catch { return { codex: "subscription", grok: "subscription" }; }
}
export function saveAgentAccess(access: Record<CliAgentProvider, AgentAccess>) {
  localStorage.setItem(ACCESS_KEY, JSON.stringify(access));
  window.dispatchEvent(new Event(ACCESS_EVENT));
}
export function activeAgentProvider(id: AgentProvider, access: Record<CliAgentProvider, AgentAccess>) {
  const brand = subscriptionProvider(id);
  return isCliAgentProvider(brand) && access[brand] === "api" ? apiCredentialProvider(brand) : brand;
}
