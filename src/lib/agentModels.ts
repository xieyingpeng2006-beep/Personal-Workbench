import { AGENT_PROVIDERS, isAgentProvider, isCliAgentProvider, type AgentProvider } from "./agentProviders";
import catalog from "./agentModelCatalog.json";
const THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const;
export type ThinkingEffort = "none" | typeof THINKING_LEVELS[number];
export interface AgentOptions { model: string; effort: ThinkingEffort; preset?: "default"; provider?: AgentProvider }
export interface AgentModel { id: string; name: string; input_modalities: string[]; effort: { supported_levels: string[]; default_level?: string; wire_levels?: Record<string,string> }; context_length?: number; context_source?: "catalog" | "docs"; source?: "catalog" | "docs" | "custom"; cli_route?: "cursor"; custom?: boolean }
export const DEFAULT_AGENT_OPTIONS: AgentOptions = { model: "deepseek-flash", effort: "low", preset: "default" };
export const AGENT_OPTIONS_KEY = "wb_agent_options_v1";
export const ON_DEMAND_AGENT_OPTIONS_KEY = "wb_agent_on_demand_options_v1";
export const PROVIDER_OPTIONS_KEY = "wb_agent_provider_options_v1";
export const CUSTOM_MODELS_KEY = "wb_agent_custom_models_v1";
export const MODEL_CATALOG_CACHE_KEY = "wb_agent_model_catalogs_v1";
interface CatalogEntry { id:string; name:string; image?:boolean; context?:number; reasoning?:string; default?:string; levels?:string[] }
export function knownModel(id: string, provider: AgentProvider): AgentModel {
  const key = provider === "gemini" ? id.replace(/^models\//, "") : id;
  const entry = provider === "custom" ? undefined : (catalog[provider] as CatalogEntry[]).find(m => m.id === key);
  const reasoning=entry?.reasoning;
  return {id,name:entry?.name ?? id,input_modalities:entry?.image ? ["text","image"] : ["text"],
    effort:{supported_levels:entry?.levels ?? (reasoning === "glm-high-max" ? ["high","max"] : reasoning ? ["low","high","max"] : []),default_level:entry?.default,
      wire_levels:reasoning === "qwen38" ? {low:"low",high:"medium",max:"xhigh"} : undefined},
    context_length:entry?.context,context_source:entry?.context ? "docs" : undefined,source:entry ? "docs" : "custom"};
}
export function providerModels(provider: AgentProvider): AgentModel[] {
  if (provider === "custom") return [];
  return catalog[provider].map(m => knownModel(m.id, provider));
}
export const FALLBACK_MODELS = providerModels("deepseek");
export function validModelId(value: unknown, provider: AgentProvider = "deepseek"): value is string {
  const pattern = provider === "custom" ? /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,127}$/
    : provider === "codex" ? /^(?:gpt-|codex-|o[1-9](?=-|$))[a-zA-Z0-9._-]*$/
    : provider === "openai" ? /^(?:gpt-|chatgpt-|o[1-9](?=-|$))[a-zA-Z0-9._-]*$/
    : provider === "grok" || provider === "xai" ? /^grok-[a-zA-Z0-9._-]+$/
    : provider === "gemini" ? /^(?:models\/)?gemini-[a-zA-Z0-9._-]+$/ : /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;
  return typeof value === "string" && value.length <= 128 && pattern.test(value);
}
export const hasApiEffortLevels = (provider?: AgentProvider) => provider === "openai" || provider === "xai" || provider === "gemini";

// OpenAI's GPT-6 family requires Responses for tool calls at the exposed reasoning levels.
export function usesChatCompletionTools(options: AgentOptions): boolean {
  return !isCliAgentProvider(options.provider) && !(options.provider === "openai" && /^gpt-6(?:[.-]|$)/.test(options.model));
}

function parseOptions(v: unknown): AgentOptions | null {
  if(!v || typeof v!=="object") return null;
  const stored = v as Omit<AgentOptions, "provider"> & { provider?: AgentProvider | "grok-cursor" };
  const x: AgentOptions = { ...stored, provider: stored.provider === "grok-cursor" ? "grok" : stored.provider };
  if (isCliAgentProvider(x.provider)) {
    const rows = loadAgentCatalog(x.provider);
    const selected = rows.find(row => row.id === x.model) ?? rows[0];
    if (selected.id === x.model && x.preset !== "default" && x.effort !== "none" && supportedThinkingLevels(selected).includes(x.effort)) {
      return { provider: x.provider, model: x.model, effort: x.effort };
    }
    return defaultModelOptions(selected, x.provider);
  }
  if((x.provider!==undefined && !isAgentProvider(x.provider)) ||
    (!validModelId(x.model, x.provider) && !(x.provider==="custom" && x.model==="")) ||
    !(hasApiEffortLevels(x.provider) ? ["none", ...THINKING_LEVELS] : ["none", "low", "high", "max"]).includes(x.effort)) return null;
  const provider=x.provider??"deepseek", model=knownModel(x.model,provider);
  if(provider==="custom" || (hasApiEffortLevels(provider) && !supportsOptions(model, x))) return defaultModelOptions(model,provider);
  if(x.preset==="default" || (x.effort==="none" && supportedThinkingLevels(model).length)) return defaultModelOptions(model,provider);
  return {...(provider==="deepseek"?{}:{provider}),model:x.model,effort:x.effort};
}
export function loadAgentOptions(key = AGENT_OPTIONS_KEY): AgentOptions {
  try {
    const raw = localStorage.getItem(key) ?? localStorage.getItem(AGENT_OPTIONS_KEY);
    const options = parseOptions(JSON.parse(raw ?? "null"));
    if (options && (key !== ON_DEMAND_AGENT_OPTIONS_KEY || !isCliAgentProvider(options.provider))) return options;
  } catch { /* Keep the default usable. */ }
  return {...DEFAULT_AGENT_OPTIONS};
}
export function loadProviderOptions(provider: AgentProvider): AgentOptions {
  try {
    const stored = JSON.parse(localStorage.getItem(PROVIDER_OPTIONS_KEY) || "{}");
    const v = parseOptions(stored[provider] ?? (provider === "grok" ? stored["grok-cursor"] : undefined));
    if (v && (v.provider ?? "deepseek") === provider) return v;
  } catch { /* Keep default available. */ }
  if (isCliAgentProvider(provider)) return defaultModelOptions(loadAgentCatalog(provider)[0], provider);
  return provider === "deepseek" ? {...DEFAULT_AGENT_OPTIONS} : defaultModelOptions(knownModel(AGENT_PROVIDERS.find(p=>p.id===provider)!.model,provider),provider);
}
export function loadCustomModels(provider: AgentProvider): AgentModel[] {
  if (isCliAgentProvider(provider)) return [];
  try { const rows=JSON.parse(localStorage.getItem(CUSTOM_MODELS_KEY)||"{}")[provider]; if(Array.isArray(rows)) return rows.slice(0,32).filter(v=>validModelId(v?.id,provider) && typeof v.name==="string").map(v=>({...knownModel(v.id,provider),name:v.name.slice(0,100),custom:true,source:"custom"})); } catch { /* Malformed preferences are ignored. */ }
  return [];
}
export function writeCustomModels(provider: AgentProvider, rows: Pick<AgentModel, "id" | "name">[]) {
  const all = JSON.parse(localStorage.getItem(CUSTOM_MODELS_KEY) || "{}");
  all[provider] = rows.map(({ id, name }) => ({ id, name }));
  localStorage.setItem(CUSTOM_MODELS_KEY, JSON.stringify(all));
  window.dispatchEvent(new Event("wb-agent-model-catalog-changed"));
}
export function parseAgentModels(value: unknown, provider: AgentProvider = "deepseek"): AgentModel[] {
  if (!Array.isArray(value)) throw Error("模型目录格式无效");
  const result: AgentModel[] = [];
  for (const row of value.slice(0,512)) {
    const v = provider === "gemini" && typeof row?.id === "string" ? { ...row, id: row.id.replace(/^models\//, "") } : row;
    if (!v || !validModelId(v.id, provider) || result.some(m=>m.id===v.id)) continue;
    if (/embed|rerank|tts|asr|image|video|audio|omni/i.test(v.id)) continue;
    if (provider === "openai" && /realtime|instruct|(^|-)codex($|-)|-search-|deep-research/.test(v.id) && v.id.toLowerCase() !== "gpt-5-search-api") continue;
    if (provider === "gemini" && /-live-|^gemini-live-/.test(v.id)) continue;
    if(Array.isArray(v.output_modalities) && !v.output_modalities.includes("text")) continue;
    const fallback=knownModel(v.id,provider), context=Number(v.context_length ?? v.context_window);
    const reportedLevels: unknown = v.effort?.supported_levels;
    const levels = Array.isArray(reportedLevels) && isCliAgentProvider(provider)
      ? THINKING_LEVELS.filter(level => reportedLevels.includes(level))
      : Array.isArray(reportedLevels) && provider !== "custom" && !hasApiEffortLevels(provider)
        ? ["low", "high", "max"].filter(level => reportedLevels.includes(level))
        : fallback.effort.supported_levels;
    const label = typeof v.name === "string" ? v.name.trim().slice(0, 100) : "";
    const cliRoute = provider === "grok" && v.cli_route === "cursor" ? "cursor" : undefined;
    result.push({...fallback,id:v.id,name:isCliAgentProvider(provider) && fallback.source === "docs" ? fallback.name : label || fallback.name,
      source:v.catalog_source==="docs"?"docs":"catalog",
      context_length:Number.isSafeInteger(context)&&context>0?context:fallback.context_length,
      context_source:Number.isSafeInteger(context)&&context>0?"catalog":fallback.context_source,
      input_modalities:!isCliAgentProvider(provider)&&Array.isArray(v.input_modalities)?v.input_modalities.filter((x:unknown)=>x==="text"||x==="image"):fallback.input_modalities,
      cli_route:cliRoute,
      effort:{...fallback.effort,supported_levels:cliRoute ? [] : isCliAgentProvider(provider) && !levels.length ? fallback.effort.supported_levels : levels},
    });
  }
  if (!result.length) throw Error("模型目录为空");
  return result;
}
export function supportedThinkingLevels(model?: AgentModel) {
  return THINKING_LEVELS.filter(level => model?.effort.supported_levels.includes(level));
}
export function defaultThinkingEffort(model?: AgentModel): ThinkingEffort {
  return supportedThinkingLevels(model)[0] ?? "none";
}
export function defaultModelOptions(model: AgentModel, provider: AgentProvider = "deepseek"): AgentOptions {
  return { ...(provider === "deepseek" ? {} : {provider}), model:model.id, effort:defaultThinkingEffort(model), preset:"default" };
}
export function supportsOptions(model: AgentModel | undefined, options: AgentOptions): boolean {
  if(!model) return false;
  return options.effort === "none" ? !supportedThinkingLevels(model).length : model.effort.supported_levels.includes(options.effort);
}
export function modelOptions(options: AgentOptions, model: AgentModel): AgentOptions {
  // A different model starts at low; preserve an explicit choice for the same model.
  if(options.model !== model.id || options.preset === "default") return defaultModelOptions(model,options.provider);
  const next={...options,model:model.id};
  return supportsOptions(model,next) ? next : defaultModelOptions(model,options.provider);
}
/** Only these documented text-model families form the managed built-in list. */
export function modelFamily(id: string, provider: AgentProvider): string | null {
  const value=id.toLowerCase();
  if(provider==="deepseek") {
    if(value==="deepseek-flash" || /^deepseek-v\d+(?:\.\d+)?-flash$/.test(value)) return "flash";
    if(/^deepseek-v\d+(?:\.\d+)?-pro$/.test(value)) return "pro";
  }
  if(provider==="kimi") {
    if(/^kimi-k\d+(?:\.\d+)?(?:-pro|-code)?-highspeed$/.test(value)) return "fast";
    if(/^kimi-k\d+(?:\.\d+)?(?:-pro)?$/.test(value)) return "main";
    if(/^kimi-k\d+(?:\.\d+)?-code$/.test(value)) return "code";
  }
  if(provider==="glm") { const m=value.match(/^glm-\d+(?:\.\d+)?(?:-(flash|flashx))?$/); if(m) return m[1]??"main"; }
  if(provider==="qwen") { const m=value.match(/^qwen(?:\d+(?:\.\d+)?)?-(flash|max|plus|coder-plus|coder-flash)$/); if(m) return m[1]; }
  return null;
}
function compareVersion(a:AgentModel,b:AgentModel):number {
  const parts=(m:AgentModel)=>(m.id.match(/\d+(?:\.\d+)?/)?.[0]??"0").split(".").map(Number);
  const av=parts(a),bv=parts(b);
  for(let i=0;i<Math.max(av.length,bv.length);i++) if((av[i]??0)!==(bv[i]??0)) return (av[i]??0)-(bv[i]??0);
  return Number(a.id.includes("-pro"))-Number(b.id.includes("-pro"));
}
export function builtInModels(rows:AgentModel[],provider:AgentProvider):AgentModel[] {
  if (provider === "grok" && !rows.some(row => row.id === "grok-4.7")) {
    return [knownModel("grok-4.7", provider), ...rows];
  }
  const latest=new Map<string,AgentModel>();
  for(const row of rows) {
    const family=modelFamily(row.id,provider); if(!family) continue;
    const old=latest.get(family);
    if(!old || row.id==="deepseek-flash" || (old.id!=="deepseek-flash" && compareVersion(row,old)>0)) latest.set(family,row);
  }
  // A new official family remains discoverable even before the family classifier is updated.
  return latest.size ? [...latest.values()] : rows;
}
export function loadAgentCatalog(provider: AgentProvider): AgentModel[] {
  try {
    const entry = JSON.parse(localStorage.getItem(MODEL_CATALOG_CACHE_KEY) || "{}")[provider];
    if (entry) return builtInModels(parseAgentModels(entry.models, provider), provider);
  } catch { /* Use the bundled directory when the local cache is unavailable. */ }
  return builtInModels(providerModels(provider), provider);
}
export function upgradedOptions(options:AgentOptions,rows:AgentModel[],custom:AgentModel[]):AgentOptions {
  if(custom.some(m=>m.id===options.model)) return options;
  const provider=options.provider??"deepseek",family=modelFamily(options.model,provider);
  if(!family) return options;
  const replacement=rows.find(m=>modelFamily(m.id,provider)===family);
  if(!replacement || replacement.id===options.model) return options;
  const previous=knownModel(options.model,provider);
  // Partial/older catalogs must not downgrade a selection to an earlier generation.
  if(replacement.id!=="deepseek-flash" && compareVersion(replacement,previous)<0) return options;
  const next={...options,model:replacement.id};
  return options.preset!=="default" && supportsOptions(replacement,next) ? next : defaultModelOptions(replacement,provider);
}
