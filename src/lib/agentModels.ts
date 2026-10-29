export type ThinkingEffort = "none" | "low" | "high" | "max";
export interface AgentOptions { model: string; effort: ThinkingEffort; preset?: "default" }
export interface AgentModel { id: string; name: string; input_modalities: string[]; effort: { supported_levels: string[] }; context_length?: number; context_source?: "catalog" | "docs" }
export const DEFAULT_AGENT_OPTIONS: AgentOptions = { model: "deepseek-flash", effort: "low", preset: "default" };
export const EFFORT_LABELS: Record<ThinkingEffort, string> = { none: "关闭 · 快速回答", low: "低", high: "高", max: "最高" };
export const FALLBACK_MODELS: AgentModel[] = [
  { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", input_modalities: ["text", "image"], effort: { supported_levels: ["low", "high", "max"] } },
  { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", input_modalities: ["text"], effort: { supported_levels: ["low", "high", "max"] } },
];
export const AGENT_OPTIONS_KEY = "wb_agent_options_v1";
export function validModelId(value: unknown): value is string {
  return typeof value === "string" && /^deepseek-[a-zA-Z0-9._-]{1,80}$/.test(value);
}
export function loadAgentOptions(): AgentOptions {
  try {
    const v = JSON.parse(localStorage.getItem(AGENT_OPTIONS_KEY) || "null");
    if (v && validModelId(v.model) && Object.prototype.hasOwnProperty.call(EFFORT_LABELS, v.effort)) {
      if (v.effort === "none" || (v.effort === "low" && v.preset === "default")) return { model:v.model, effort:"low", preset:"default" };
      return { model: v.model, effort: v.effort };
    }
  } catch { /* Invalid preferences do not prevent opening the Agent. */ }
  return { ...DEFAULT_AGENT_OPTIONS };
}
export function parseAgentModels(value: unknown): AgentModel[] {
  if (!Array.isArray(value)) throw Error("模型目录格式无效");
  const result: AgentModel[] = [];
  for (const v of value.slice(0, 64)) {
    if (!v || !validModelId(v.id) || result.some(m => m.id === v.id)) continue;
    const fallback = FALLBACK_MODELS.find(m => m.id === v.id);
    const context = Number(v.context_length ?? v.context_window);
    const known = /^(deepseek-flash|deepseek-v4-pro)$/.test(v.id);
    result.push({ id: v.id, name: typeof v.name === "string" && v.name.trim() ? v.name.trim().slice(0, 100) : v.id,
      context_length: Number.isSafeInteger(context) && context > 0 ? context : known ? 1000000 : undefined,
      context_source: Number.isSafeInteger(context) && context > 0 ? "catalog" : known ? "docs" : undefined,
      input_modalities: Array.isArray(v.input_modalities) ? v.input_modalities.filter((x: unknown) => x === "text" || x === "image") : fallback?.input_modalities ?? ["text"],
      effort: { supported_levels: Array.isArray(v.effort?.supported_levels) ? v.effort.supported_levels.filter((x: unknown) => x === "low" || x === "high" || x === "max") : fallback?.effort.supported_levels ?? [] },
    });
  }
  if (!result.length) throw Error("模型目录为空");
  return result;
}
export function supportsOptions(model: AgentModel | undefined, options: AgentOptions): boolean {
  return !!model && model.effort.supported_levels.includes(options.preset === "default" || options.effort === "none" ? "low" : options.effort);
}
