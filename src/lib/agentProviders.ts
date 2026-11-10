export const AGENT_PROVIDERS = [
  { id: "deepseek", name: "DeepSeek", model: "deepseek-flash" },
  { id: "kimi", name: "Kimi", model: "kimi-k3.1-pro" },
  { id: "glm", name: "智谱 GLM", model: "glm-5.3-flash" },
  { id: "qwen", name: "千问", model: "qwen3.8-flash" },
] as const;
export type AgentProvider = typeof AGENT_PROVIDERS[number]["id"];
export function isAgentProvider(value: unknown): value is AgentProvider {
  return AGENT_PROVIDERS.some(p => p.id === value);
}
export const providerName = (id: AgentProvider = "deepseek") => AGENT_PROVIDERS.find(p => p.id === id)!.name;
export const providerAccountNames: Record<AgentProvider, string> = {
  deepseek: "深度求索DeepSeek",
  kimi: "月之暗面Kimi",
  glm: "智谱GLM",
  qwen: "千问Qwen",
};
