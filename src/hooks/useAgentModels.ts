import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AGENT_OPTIONS_KEY, PROVIDER_OPTIONS_KEY, MODEL_CATALOG_CACHE_KEY, knownModel, loadAgentOptions, loadAgentCatalog, loadCustomModels, loadProviderOptions, writeCustomModels, parseAgentModels, builtInModels, upgradedOptions, modelOptions, validModelId, type AgentModel, type AgentOptions } from "../lib/agentModels";
import { AGENT_PROVIDERS, activeAgentProvider, isCliAgentProvider, useAgentAccess, type AgentProvider } from "../lib/agentProviders";
function mergeModels(official: AgentModel[], custom: AgentModel[], provider: AgentProvider): AgentModel[] {
  return [
    ...official.filter(model => !custom.some(saved => saved.id === model.id)),
    ...custom.map(saved => {
      const listed = official.find(model => model.id === saved.id);
      if (listed) return { ...listed, name: provider === "custom" ? saved.name : listed.name, custom: true };
      const bundled = knownModel(saved.id, provider);
      return bundled.source === "docs" ? { ...saved, name: bundled.name } : saved;
    }),
  ];
}
export function useAgentModels(keyState: boolean | {provider:string;configured:boolean}, showToast: (message: string) => void) {
  const [savedOptions,setOptions]=useState(loadAgentOptions);
  const access = useAgentAccess();
  const savedProvider = savedOptions.provider ?? "deepseek";
  const provider = activeAgentProvider(savedProvider, access);
  const options = provider === savedProvider ? savedOptions : loadProviderOptions(provider);
  const optionsRef=useRef(options); optionsRef.current=options;
  const hasKey=typeof keyState==="boolean" ? keyState : keyState.provider===provider && keyState.configured;
  const cli = isCliAgentProvider(provider);
  const [catalog,setCatalog]=useState(()=>({provider,models:loadAgentCatalog(provider)}));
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
    if ((!hasKey && !cli) || inFlight.current) return;
    const id=++epoch.current; inFlight.current=true;setRefreshing(true);
    try {
      const result=builtInModels(parseAgentModels(await invoke("deepseek_models",provider==="deepseek"?undefined:{provider}),provider),provider);
      if(epoch.current===id) {
        setCatalog({provider,models:result});setError("");refreshedAt.current=Date.now();
        const current=optionsRef.current;
        if((current.provider??"deepseek")===provider) {
          const updated=cli ? current : upgradedOptions(current,result,loadCustomModels(provider));
          const liveModel=result.find(model => model.id === updated.model) ?? (cli ? result[0] : undefined);
          const next=liveModel ? modelOptions(updated, liveModel) : updated;
          if(next.model!==current.model || next.effort!==current.effort || next.preset!==current.preset) choose(next);
        }
        try { const all=JSON.parse(localStorage.getItem(MODEL_CATALOG_CACHE_KEY)||"{}"); all[provider]={models:result,updated:Date.now()};localStorage.setItem(MODEL_CATALOG_CACHE_KEY,JSON.stringify(all)); window.dispatchEvent(new Event("wb-agent-model-catalog-changed")); } catch { /* Successful live catalog is usable even if the cache is full. */ }
      }
    } catch { if(epoch.current===id) setError(cli ? "未读取到本机 CLI 目录，当前显示参考型号。可用型号以 CLI 账号为准。" : provider === "custom" ? "无法读取 /models，保留已有目录与自定义模型" : "暂未同步官网，保留已有目录与自定义模型"); }
    finally { if(epoch.current===id) {inFlight.current=false;setRefreshing(false);} }
  };
  useEffect(()=>{
    refreshedAt.current=0;
    setError("");setRefreshing(false);void refresh();
    const focus=()=>{if(provider==="grok" || Date.now()-refreshedAt.current>=3600000) void refresh();};
    const online=()=>{void refresh();};
    const credentialChanged=(event: Event)=>{
      if (provider === "grok") { void refresh(); return; }
      if(provider!=="custom" || (event as CustomEvent).detail!==provider) return;
      epoch.current++;
      inFlight.current=false;
      setCatalog({provider,models:[]});
      void refresh();
    };
    const timer=window.setInterval(focus,3600000);
    window.addEventListener("focus",focus);window.addEventListener("online",online);
    window.addEventListener("wb-api-keys-changed",credentialChanged);
    return ()=>{epoch.current++;inFlight.current=false;window.clearInterval(timer);window.removeEventListener("focus",focus);window.removeEventListener("online",online);window.removeEventListener("wb-api-keys-changed",credentialChanged);};
  },[hasKey,provider]);
  const choose=(next:AgentOptions)=>{
    try {
      localStorage.setItem(AGENT_OPTIONS_KEY,JSON.stringify(next));setOptions(next);
      try {
        const all=JSON.parse(localStorage.getItem(PROVIDER_OPTIONS_KEY)||"{}");
        all[savedProvider] ??= savedOptions;
        all[next.provider??"deepseek"]=next;
        localStorage.setItem(PROVIDER_OPTIONS_KEY,JSON.stringify(all));
      } catch {showToast("当前模型已保存，分服务商偏好未保存");}
    } catch {showToast("模型偏好保存失败，已保留原设置");}
  };
  const addCustom=(id:string,name:string)=>{
    if(isCliAgentProvider(provider) || !validModelId(id,provider)) return false;
    try {
      const rows=loadCustomModels(provider).filter(m=>m.id!==id);
      if(rows.length>=32) {showToast("每个服务商最多保存 32 个自定义模型");return false;}
      writeCustomModels(provider, [...rows, {id,name:name.trim().slice(0,100)||id}]);
      return true;
    } catch {showToast("自定义模型保存失败，输入已保留");return false;}
  };
  const removeCustom=(id:string, source:AgentProvider=provider)=>{
    try {
      writeCustomModels(source, loadCustomModels(source).filter(m=>m.id!==id));
      const official=catalog.provider===source?catalog.models:loadAgentCatalog(source);
      if((optionsRef.current.provider??"deepseek")===source && optionsRef.current.model===id && !official.some(m=>m.id===id) && official[0]) choose(modelOptions(optionsRef.current,official[0]));
    }
    catch {showToast("自定义模型删除失败");}
  };
  const official=catalog.provider===provider?catalog.models:loadAgentCatalog(provider);
  const active=optionsRef.current;
  const missingActive=!official.some(m=>m.id===active.model)&&!custom.current.models.some(m=>m.id===active.model);
  const models=mergeModels(official, custom.current.models, provider);
  if(missingActive && active.model && (active.provider??"deepseek")===provider && !cli && provider!=="deepseek" && provider!=="custom") {
    const fallback = knownModel(active.model, provider);
    models.push({...fallback,input_modalities:["text"],effort:{supported_levels:[]}});
  }
  const allModels=AGENT_PROVIDERS.flatMap(p => {
    if (p.id !== activeAgentProvider(p.id, access)) return [];
    if(p.id===provider) return models.map(m=>({...m,provider:p.id}));
    const custom=loadCustomModels(p.id);
    return mergeModels(loadAgentCatalog(p.id), custom, p.id).map(m=>({...m,provider:p.id}));
  });
  return {options,models,allModels,error,refreshing,refresh,choose,addCustom,removeCustom};
}
