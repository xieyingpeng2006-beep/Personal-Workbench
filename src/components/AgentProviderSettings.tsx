import { useLocale } from "../lib/locale";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AGENT_PROVIDERS, apiCredentialProvider, customProtocol, customProtocolLabels, isCliAgentProvider, type AgentProvider, providerAccountNames, subscriptionProvider, type CustomProtocol } from "../lib/agentProviders";
import { defaultThinkingEffort, hasApiEffortLevels, knownModel, loadAgentOptions, loadCustomModels, loadProviderOptions, MODEL_CATALOG_CACHE_KEY, validModelId } from "../lib/agentModels";
import { ThirdPartyModels } from "./ThirdPartyModels";

function ProviderForm({ provider }: { provider: AgentProvider }) {
  const { t: ui } = useLocale();
  const custom = provider === "custom";
  const fixedApi = hasApiEffortLevels(provider);
  const keyLabel = custom ? "第三方 API Key" : `${providerAccountNames[subscriptionProvider(provider)]} API Key`;
  const [key, setKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [region, setRegion] = useState("cn");
  const [workspace, setWorkspace] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [savedBaseUrl, setSavedBaseUrl] = useState("");
  const [protocol, setProtocol] = useState<CustomProtocol>("chat_completions");
  const [savedProtocol, setSavedProtocol] = useState<CustomProtocol>("chat_completions");
  const [savedRoute, setSavedRoute] = useState("");
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [model, setModel] = useState(() => {
    const current = loadAgentOptions();
    if (custom) {
      const preferred = current.provider === "custom" ? current : loadProviderOptions("custom");
      return preferred.model || loadCustomModels("custom")[0]?.id || "";
    }
    return (current.provider ?? "deepseek") === provider ? current.model : AGENT_PROVIDERS.find(p => p.id === provider)!.model;
  });
  const lock = useRef(false), mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    void Promise.all([invoke<boolean>("has_api_key", {provider}), invoke<{region:string; workspace:string; baseUrl?:string; protocol?:CustomProtocol}>("llm_provider_config", {provider})])
      .then(([configured, config]) => { if (mounted.current) {
        setHasKey(configured); setRegion(config.region); setWorkspace(config.workspace);
        setSavedRoute(`${config.region}/${config.workspace}`);
        setBaseUrl(config.baseUrl ?? ""); setSavedBaseUrl(config.baseUrl ?? "");
        setProtocol(customProtocol(config.protocol)); setSavedProtocol(customProtocol(config.protocol)); setReady(true);
      } })
      .catch(() => { if (mounted.current) setMessage("配置读取失败，请重新打开此服务商"); })
      .finally(() => { if (mounted.current) setBusy(false); });
    return () => { mounted.current = false; };
  }, [provider]);
  const routeChanged = provider === "qwen" && hasKey && savedRoute !== `${region}/${workspace.trim()}`;
  const customUrlChanged = custom && hasKey && baseUrl.trim() !== savedBaseUrl;
  const customProtocolChanged = custom && hasKey && protocol !== savedProtocol;
  const saveProtocolOnly = customProtocolChanged && !customUrlChanged && !key.trim();
  const customTransport = { baseUrl: baseUrl.trim(), ...(protocol === "chat_completions" ? {} : { protocol }) };
  const draft = key.trim() && (fixedApi || (custom && baseUrl.trim()))
    ? { key: key.trim(), ...(custom ? customTransport : {}) }
    : undefined;
  const canTest = ready && !busy && validModelId(model.trim(), provider) &&
    (custom || fixedApi ? Boolean(draft || (hasKey && !customUrlChanged && !customProtocolChanged && !key.trim())) : hasKey && !routeChanged);
  const run = async (action: "save" | "delete" | "test") => {
    if (lock.current || !ready) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      if (action === "test") {
        const result = await invoke<string>("test_connection", {
          options: { provider, model: model.trim(), effort: fixedApi
            ? defaultThinkingEffort(knownModel(model.trim(), provider)) : "none" },
          ...(draft ? { draft } : {}),
        });
        if (mounted.current) setMessage(custom || fixedApi ? `${model.trim()} · ${result}` : result);
      } else {
        await invoke(action === "save" ? "save_api_key" : "delete_api_key", action === "save"
          ? {provider,key:key.trim(),region,workspace:workspace.trim(),...(custom ? customTransport : {})} : {provider});
        if (custom) {
          try {
            const cache = JSON.parse(localStorage.getItem(MODEL_CATALOG_CACHE_KEY) || "{}");
            delete cache.custom;
            localStorage.setItem(MODEL_CATALOG_CACHE_KEY, JSON.stringify(cache));
          } catch { /* Credential save already succeeded. */ }
        }
        window.dispatchEvent(new CustomEvent("wb-api-keys-changed", {detail:provider}));
        if (mounted.current) {
          setHasKey(action === "save"); setKey(""); setSavedRoute(`${region}/${workspace.trim()}`);
          if (custom) {
            const nextBaseUrl = action === "delete" ? "" : baseUrl.trim();
            setBaseUrl(nextBaseUrl); setSavedBaseUrl(nextBaseUrl);
            const nextProtocol = action === "delete" ? "chat_completions" : protocol;
            setProtocol(nextProtocol); setSavedProtocol(nextProtocol);
          }
          setMessage(action === "delete" ? "已删除密钥" : saveProtocolOnly ? "已保存接口协议，继续使用原密钥" : routeChanged && !key.trim() ? "已保存接入地域，继续使用原密钥" : "已加密保存到本机");
        }
      }
    } catch (e) { if (mounted.current) setMessage(String(e)); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  return <div className="agent-provider-form">
    <div className="setting-row"><div><div className="t">{keyLabel} <span className={"tag " + (hasKey ? "tag-income" : "tag-soft")}>{hasKey ? ui("已配置", "Configured") : ui("未配置", "Not configured")}</span></div>
      <div className="d">{custom ? "按服务商文档选择接口协议。Chat / Work 可读取模型列表，也可手动添加模型 ID。" : provider === "gemini" ? ui("Gemini 仅使用 Google AI Studio 签发的 API Key，固定调用 Google 官方 API。", "Gemini uses an AI Studio key and the official Google API.") : ui("使用独立的按量 API Key，保存后可在 Chat / Work 输入区选择服务商和模型。", "Save a pay-as-you-go API key to select this provider in Chat or Work.")}</div></div></div>
    <div className="agent-provider-fields">
      {(provider === "kimi" || provider === "glm" || provider === "qwen") && <label className="agent-provider-region">{ui("密钥地域", "Key region")}<select className="input" aria-label={ui("密钥地域", "Key region")} value={region} disabled={busy || !ready} onChange={e => { setRegion(e.target.value); if(e.target.value === "qianwen") setWorkspace(""); }}>
        {provider === "qwen" && <option value="qianwen">{ui("千问 AI 平台", "Qwen AI Platform")}</option>}
        <option value="cn">{provider === "qwen" ? ui("百炼 · 北京", "Model Studio · Beijing") : ui("中国", "China")}</option>
        {provider !== "qwen" ? <option value="global">{ui("国际", "International")}</option> : <><option value="sg">{ui("百炼 · 新加坡", "Model Studio · Singapore")}</option><option value="us">{ui("百炼 · 弗吉尼亚", "Model Studio · Virginia")}</option><option value="jp">{ui("百炼 · 东京", "Model Studio · Tokyo")}</option></>}
      </select></label>}
      {provider === "qwen" && region !== "qianwen" && <label>{ui("工作空间 ID", "Workspace ID")}<input className="input" aria-label={ui("千问工作空间 ID", "Qwen workspace ID")} placeholder={ui("北京 / 新加坡可留空使用旧域名", "Leave empty in Beijing or Singapore to use the previous endpoint.")} value={workspace} maxLength={63} disabled={busy || !ready} onChange={e => setWorkspace(e.target.value)}/></label>}
      {custom && <>
        <label>{ui("接口协议", "API protocol")}<select className="input" value={protocol} disabled={busy || !ready} onChange={e => { setProtocol(customProtocol(e.target.value)); setMessage(""); }}>
          {Object.entries(customProtocolLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label className="agent-provider-base">Base URL<input className="input" type="url" aria-label={ui("第三方 API Base URL", "Third-party API base URL")} placeholder="https://api.example.com/v1" value={baseUrl} maxLength={2048} disabled={busy || !ready} onChange={e => setBaseUrl(e.target.value)} spellCheck={false} /></label>
      </>}
      <label className="agent-provider-key">{hasKey ? ui("替换密钥", "Replace key") : "API Key"}<input className="input" type="password" aria-label={keyLabel} autoComplete="off" spellCheck={false} value={key} placeholder={hasKey ? ui("输入新 Key 后保存", "Enter a new key and save") : ui("输入 API Key", "Enter API key")} disabled={busy || !ready} onChange={e => setKey(e.target.value)}/></label>
      <div className="uc-actions"><button className="btn btn-primary btn-sm" disabled={busy || !ready || (!key.trim() && !routeChanged && !saveProtocolOnly) || (custom && !baseUrl.trim())} onClick={() => void run("save")}>{saveProtocolOnly ? ui("保存接口协议", "Save protocol") : routeChanged && !key.trim() ? ui("保存接入地域", "Save region") : ui("保存密钥", "Save key")}</button>
      <button className="btn btn-danger btn-sm" disabled={busy || !ready || !hasKey} onClick={() => void run("delete")}>{ui("删除密钥", "Delete key")}</button></div>
    </div>
    {provider === "glm" && <p className="d">中国和国际使用各自平台签发的 Key。</p>}
    {provider === "qwen" && <p className="d">百炼 Key 请选择签发地域。查询阿里云账户余额和百炼资源包，请配置同一账户的 AccessKey。</p>}
    {(custom || fixedApi) && <p className="d">可用当前填写或已保存的密钥测试。用量中心统计接口返回的 Token。</p>}
    {customUrlChanged && !key.trim() && <p className="d">请填写新地址对应的 API Key 进行测试。</p>}
    {customProtocolChanged && !customUrlChanged && !key.trim() && <p className="d">保存接口协议后可沿用原密钥测试。</p>}
    {custom && <p className="d">Base URL 保留服务商要求的路径前缀，例如 /v1。调用路径由所选协议自动追加。</p>}
    <div className="agent-provider-fields agent-provider-test" hidden={!custom && !fixedApi && !hasKey}>
      <label>{ui("测试模型", "Test model")}<input className="input" aria-label={ui("测试模型 ID", "Test model ID")} placeholder={custom ? ui("输入模型 ID 或从已保存模型选择", "Enter a model ID or select a saved model") : undefined}
        value={model} maxLength={128} spellCheck={false} disabled={busy} onChange={e => { setModel(e.target.value); setMessage(""); }} /></label>
      <button type="button" className="btn btn-soft btn-sm" disabled={!canTest} onClick={() => void run("test")}>{ui("测试调用（计费）", "Test call (billable)")}</button>
    </div>
    <p className="d uc-form-status" role="status">{message || (!ready && busy ? "读取配置中…" : "")}</p>
    {custom && <ThirdPartyModels onSelect={id => { setModel(id); setMessage(""); }} />}
  </div>;
}
export function AgentProviderSettings({ initialProvider }: { initialProvider?: AgentProvider }) {
  const { t: ui } = useLocale();
  const [provider, setProvider] = useState<AgentProvider>(() => apiCredentialProvider(initialProvider ?? loadAgentOptions().provider ?? "deepseek"));
  return <div className="settings-list"><div className="agent-provider-tabs" role="group" aria-label={ui("配置 API 服务商", "Configure API provider")}>{AGENT_PROVIDERS.filter(p => !isCliAgentProvider(p.id)).map(p => <button className={"btn btn-sm " + (provider === p.id ? "btn-primary" : "btn-ghost")} aria-pressed={provider === p.id} key={p.id} onClick={() => setProvider(p.id)}>{providerAccountNames[subscriptionProvider(p.id)]}</button>)}</div><ProviderForm key={provider} provider={provider}/></div>;
}
