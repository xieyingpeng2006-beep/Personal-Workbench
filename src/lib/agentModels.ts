import { AGENT_PROVIDERS, isAgentProvider, type AgentProvider } from "./agentProviders";
import catalog from "./agentModelCatalog.json";
export type ThinkingEffort = "none" | "low" | "high" | "max";
export interface AgentOptions { model: string; effort: ThinkingEffort; preset?: "default"; provider?: AgentProvider }
export interface AgentModel { id: string; name: string; input_modalities: string[]; effort: { supported_levels: string[]; default_level?: string; wire_levels?: Record<string,string> }; context_length?: number; context_source?: "catalog" | "docs"; source?: "catalog" | "docs" | "custom"; custom?: boolean }
export const DEFAULT_AGENT_OPTIONS: AgentOptions = { model: "deepseek-flash", effort: "low", preset: "default" };
export const EFFORT_LABELS: Record<ThinkingEffort, string> = { none: "模型默认", low: "低", high: "高", max: "最高" };
export const AGENT_OPTIONS_KEY = "wb_agent_options_v1";
export const PROVIDER_OPTIONS_KEY = "wb_agent_provider_options_v1";
export const CUSTOM_MODELS_KEY = "wb_agent_custom_models_v1";
interface CatalogEntry { id:string; name:string; image?:boolean; context?:number; reasoning?:string; default?:string }
export function knownModel(id: string, provider: AgentProvider): AgentModel {
  const entry = (catalog[provider] as CatalogEntry[]).find(m => m.id === id);
  const reasoning=entry?.reasoning;
  return {id,name:entry?.name ?? id,input_modalities:entry?.image ? ["text","image"] : ["text"],
    effort:{supported_levels:reasoning === "glm-high-max" ? ["high","max"] : reasoning ? ["low","high","max"] : [],default_level:entry?.default,
      wire_levels:reasoning === "qwen38" ? {low:"low",high:"medium",max:"xhigh"} : undefined},
    context_length:entry?.context,context_source:entry?.context ? "docs" : undefined,source:entry ? "docs" : "custom"};
}
export function providerModels(provider: AgentProvider): AgentModel[] { return catalog[provider].map(m => knownModel(m.id,provider)); }
export const FALLBACK_MODELS = providerModels("deepseek");
export function validModelId(value: unknown, _provider: AgentProvider = "deepseek"): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(value);
}
function parseOptions(v: unknown): AgentOptions | null {
  if(!v || typeof v!=="object") return null;
  const x=v as AgentOptions;
  if((x.provider!==undefined && !isAgentProvider(x.provider)) || !validModelId(x.model) || !Object.prototype.hasOwnProperty.call(EFFORT_LABELS,x.effort)) return null;
  const provider=x.provider??"deepseek", model=knownModel(x.model,provider);
  if(x.preset==="default" || (x.effort==="none" && model.effort.supported_levels.includes("low"))) return defaultModelOptions(model,provider);
  return {...(provider==="deepseek"?{}:{provider}),model:x.model,effort:x.effort};
}
export function loadAgentOptions(): AgentOptions {
  try { return parseOptions(JSON.parse(localStorage.getItem(AGENT_OPTIONS_KEY)||"null")) ?? {...DEFAULT_AGENT_OPTIONS}; } catch { return {...DEFAULT_AGENT_OPTIONS}; }
}
export function loadProviderOptions(provider: AgentProvider): AgentOptions {
  try { const v=parseOptions(JSON.parse(localStorage.getItem(PROVIDER_OPTIONS_KEY)||"{}")[provider]); if(v && (v.provider??"deepseek")===provider) return v; } catch { /* Keep default available. */ }
  return provider === "deepseek" ? {...DEFAULT_AGENT_OPTIONS} : defaultModelOptions(knownModel(AGENT_PROVIDERS.find(p=>p.id===provider)!.model,provider),provider);
}
export function loadCustomModels(provider: AgentProvider): AgentModel[] {
  try { const rows=JSON.parse(localStorage.getItem(CUSTOM_MODELS_KEY)||"{}")[provider]; if(Array.isArray(rows)) return rows.slice(0,32).filter(v=>validModelId(v?.id) && typeof v.name==="string").map(v=>({...knownModel(v.id,provider),name:v.name.slice(0,100),custom:true,source:"custom"})); } catch { /* Malformed preferences are ignored. */ }
  return [];
}
export function parseAgentModels(value: unknown, provider: AgentProvider = "deepseek"): AgentModel[] {
  if (!Array.isArray(value)) throw Error("模型目录格式无效");
  const result: AgentModel[] = [];
  for (const v of value.slice(0,512)) {
    if (!v || !validModelId(v.id) || result.some(m=>m.id===v.id)) continue;
    if (/embed|rerank|tts|asr|image|video|audio|omni/i.test(v.id)) continue;
    if(Array.isArray(v.output_modalities) && !v.output_modalities.includes("text")) continue;
    const fallback=knownModel(v.id,provider), context=Number(v.context_length ?? v.context_window);
    const levels=Array.isArray(v.effort?.supported_levels) ? v.effort.supported_levels.filter((x:unknown)=>x==="low"||x==="high"||x==="max") : fallback.effort.supported_levels;
    result.push({...fallback,id:v.id,name:typeof v.name==="string" && v.name.trim()?v.name.trim().slice(0,100):fallback.name,
      source:v.catalog_source==="docs"?"docs":"catalog",
      context_length:Number.isSafeInteger(context)&&context>0?context:fallback.context_length,
      context_source:Number.isSafeInteger(context)&&context>0?"catalog":fallback.context_source,
      input_modalities:Array.isArray(v.input_modalities)?v.input_modalities.filter((x:unknown)=>x==="text"||x==="image"):fallback.input_modalities,
      effort:{...fallback.effort,supported_levels:levels},
    });
  }
  if (!result.length) throw Error("模型目录为空");
  return result;
}
export function defaultModelOptions(model: AgentModel, provider: AgentProvider = "deepseek"): AgentOptions {
  return { ...(provider === "deepseek" ? {} : {provider}), model:model.id, effort:model.effort.supported_levels.includes("low") ? "low" : "none", preset:"default" };
}
export function supportsOptions(model: AgentModel | undefined, options: AgentOptions): boolean {
  if(!model) return false;
  return options.effort === "none" || model.effort.supported_levels.includes(options.effort);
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
  const latest=new Map<string,AgentModel>();
  for(const row of rows) {
    const family=modelFamily(row.id,provider); if(!family) continue;
    const old=latest.get(family);
    if(!old || row.id==="deepseek-flash" || (old.id!=="deepseek-flash" && compareVersion(row,old)>0)) latest.set(family,row);
  }
  // A new official family remains discoverable even before the family classifier is updated.
  return latest.size ? [...latest.values()] : rows;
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
