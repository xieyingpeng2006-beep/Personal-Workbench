import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AGENT_OPTIONS_KEY, PROVIDER_OPTIONS_KEY, CUSTOM_MODELS_KEY, loadAgentOptions, loadCustomModels, parseAgentModels, providerModels, builtInModels, upgradedOptions, modelOptions, validModelId, type AgentModel, type AgentOptions } from "../lib/agentModels";
import { AGENT_PROVIDERS, type AgentProvider } from "../lib/agentProviders";
const CACHE_KEY="wb_agent_model_catalogs_v1";
function cached(provider:AgentProvider): AgentModel[] {
  try { const entry=JSON.parse(localStorage.getItem(CACHE_KEY)||"{}")[provider]; if(entry) return builtInModels(parseAgentModels(entry.models,provider),provider); } catch { /* Built-in official snapshot stays available. */ }
  return builtInModels(providerModels(provider),provider);
}
export function useAgentModels(keyState: boolean | {provider:string;configured:boolean}, showToast: (message: string) => void) {
  const [options,setOptions]=useState(loadAgentOptions);
  const provider=options.provider??"deepseek";
  const optionsRef=useRef(options); optionsRef.current=options;
  const hasKey=typeof keyState==="boolean" ? keyState : keyState.provider===provider && keyState.configured;
  const [catalog,setCatalog]=useState(()=>({provider,models:cached(provider)}));
  const [customRevision,setCustomRevision]=useState(0);
  useEffect(() => {
    const changed = () => setCustomRevision(n => n + 1);
    window.addEventListener("wb-agent-model-catalog-changed", changed);
    window.addEventListener("storage", changed);
    return () => { window.removeEventListener("wb-agent-model-catalog-changed", changed); window.removeEventListener("storage", changed); };
  }, []);
  const custom=useRef<{provider:AgentProvider;revision:number;models:AgentModel[]} | null>(null);
  if(custom.current?.provider!==provider || custom.current.revision!==customRevision) custom.current={provider,revision:customRevision,models:loadCustomModels(provider)};
  const [error,setError]=useState("");
  const [refreshing,setRefreshing]=useState(false);
  const epoch=useRef(0),inFlight=useRef(false),refreshedAt=useRef(0);
  const refresh=async()=>{
    if(!hasKey||inFlight.current) return;
    const id=++epoch.current; inFlight.current=true;setRefreshing(true);
    try {
      const result=builtInModels(parseAgentModels(await invoke("deepseek_models",provider==="deepseek"?undefined:{provider}),provider),provider);
      if(epoch.current===id) {
        setCatalog({provider,models:result});setError("");refreshedAt.current=Date.now();
        const current=optionsRef.current;
        if((current.provider??"deepseek")===provider) {
          const next=upgradedOptions(current,result,loadCustomModels(provider));
          if(next!==current) choose(next);
        }
        try { const all=JSON.parse(localStorage.getItem(CACHE_KEY)||"{}"); all[provider]={models:result,updated:Date.now()};localStorage.setItem(CACHE_KEY,JSON.stringify(all)); window.dispatchEvent(new Event("wb-agent-model-catalog-changed")); } catch { /* Successful live catalog is usable even if the cache is full. */ }
      }
    } catch { if(epoch.current===id) setError("暂未同步官网，保留已有目录与自定义模型"); }
    finally { if(epoch.current===id) {inFlight.current=false;setRefreshing(false);} }
  };
  useEffect(()=>{
    setError("");setRefreshing(false);void refresh();
    const focus=()=>{if(Date.now()-refreshedAt.current>=3600000) void refresh();};
    const online=()=>{void refresh();};
    const timer=window.setInterval(focus,3600000);
    window.addEventListener("focus",focus);window.addEventListener("online",online);
    return ()=>{epoch.current++;inFlight.current=false;window.clearInterval(timer);window.removeEventListener("focus",focus);window.removeEventListener("online",online);};
  },[hasKey,provider]);
  const choose=(next:AgentOptions)=>{
    try {
      localStorage.setItem(AGENT_OPTIONS_KEY,JSON.stringify(next));setOptions(next);
      try { const all=JSON.parse(localStorage.getItem(PROVIDER_OPTIONS_KEY)||"{}");all[next.provider??"deepseek"]=next;localStorage.setItem(PROVIDER_OPTIONS_KEY,JSON.stringify(all)); } catch {showToast("当前模型已保存，分服务商偏好未保存");}
    } catch {showToast("模型偏好保存失败，已保留原设置");}
  };
  const addCustom=(id:string,name:string)=>{
    if(!validModelId(id,provider)) return false;
    try {
      const all=JSON.parse(localStorage.getItem(CUSTOM_MODELS_KEY)||"{}"); const rows=loadCustomModels(provider).filter(m=>m.id!==id);
      if(rows.length>=32) {showToast("每个服务商最多保存 32 个自定义模型");return false;}
      all[provider]=[...rows.map(m=>({id:m.id,name:m.name})),{id,name:name.trim().slice(0,100)||id}];
      localStorage.setItem(CUSTOM_MODELS_KEY,JSON.stringify(all));window.dispatchEvent(new Event("wb-agent-model-catalog-changed"));return true;
    } catch {showToast("自定义模型保存失败，输入已保留");return false;}
  };
  const removeCustom=(id:string, source:AgentProvider=provider)=>{
    try {
      const all=JSON.parse(localStorage.getItem(CUSTOM_MODELS_KEY)||"{}");
      all[source]=loadCustomModels(source).filter(m=>m.id!==id).map(m=>({id:m.id,name:m.name}));
      localStorage.setItem(CUSTOM_MODELS_KEY,JSON.stringify(all));window.dispatchEvent(new Event("wb-agent-model-catalog-changed"));
      const official=catalog.provider===source?catalog.models:cached(source);
      if((optionsRef.current.provider??"deepseek")===source && optionsRef.current.model===id && !official.some(m=>m.id===id) && official[0]) choose(modelOptions(optionsRef.current,official[0]));
    }
    catch {showToast("自定义模型删除失败");}
  };
  const official=catalog.provider===provider?catalog.models:cached(provider);
  const active=optionsRef.current;
  const missingActive=!official.some(m=>m.id===active.model)&&!custom.current.models.some(m=>m.id===active.model);
  const models=[...official.filter(m=>!custom.current!.models.some(c=>c.id===m.id)),...custom.current.models];
  if(missingActive && (active.provider??"deepseek")===provider && provider!=="deepseek") models.push({...providerModels(provider).find(m=>m.id===active.model),id:active.model,name:active.model,input_modalities:["text"],effort:{supported_levels:[]}});
  const allModels=AGENT_PROVIDERS.flatMap(p => {
    if(p.id===provider) return models.map(m=>({...m,provider:p.id}));
    const custom=loadCustomModels(p.id);
    return [...cached(p.id).filter(m=>!custom.some(c=>c.id===m.id)),...custom].map(m=>({...m,provider:p.id}));
  });
  return {options,models,allModels,error,refreshing,refresh,choose,addCustom,removeCustom};
}
