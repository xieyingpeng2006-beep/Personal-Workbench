import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AGENT_PROVIDERS, type AgentProvider, providerAccountNames } from "../lib/agentProviders";
import { loadAgentOptions, validModelId } from "../lib/agentModels";

function ProviderForm({ provider }: { provider: AgentProvider }) {
  const [key, setKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [region, setRegion] = useState("cn");
  const [workspace, setWorkspace] = useState("");
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [model, setModel] = useState(() => { const v = loadAgentOptions(); return (v.provider ?? "deepseek") === provider ? v.model : AGENT_PROVIDERS.find(p => p.id === provider)!.model; });
  const lock = useRef(false), mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    void Promise.all([invoke<boolean>("has_api_key", {provider}), invoke<{region:string; workspace:string}>("llm_provider_config", {provider})])
      .then(([configured, config]) => { if (mounted.current) { setHasKey(configured); setRegion(config.region); setWorkspace(config.workspace); setReady(true); } })
      .catch(() => { if (mounted.current) setMessage("配置读取失败，请重新打开此服务商"); })
      .finally(() => { if (mounted.current) setBusy(false); });
    return () => { mounted.current = false; };
  }, [provider]);
  const run = async (action: "save" | "delete" | "test") => {
    if (lock.current || !ready) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      if (action === "test") {
        const result = await invoke<string>("test_connection", {options:{provider,model:model.trim(),effort:"none"}});
        if (mounted.current) setMessage(result);
      } else {
        await invoke(action === "save" ? "save_api_key" : "delete_api_key", action === "save" ? {provider,key:key.trim(),region,workspace:workspace.trim()} : {provider});
        window.dispatchEvent(new CustomEvent("wb-api-keys-changed", {detail:provider}));
        if (mounted.current) { setHasKey(action === "save"); setKey(""); setMessage(action === "save" ? "已加密保存到本机" : "已删除密钥"); }
      }
    } catch (e) { if (mounted.current) setMessage(String(e)); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  return <div className="agent-provider-form">
    <div className="setting-row"><div><div className="t">{providerAccountNames[provider]} API Key <span className={"tag " + (hasKey ? "tag-income" : "tag-soft")}>{hasKey ? "已配置" : "未配置"}</span></div>
      <div className="d">使用独立的按量 API Key；保存后可在 Chat / Work 输入区选择服务商和模型。</div></div></div>
    <div className="agent-provider-fields">
      {(provider === "kimi" || provider === "glm" || provider === "qwen") && <label className="agent-provider-region">密钥地域<select className="input" aria-label="密钥地域" value={region} disabled={busy || !ready} onChange={e => { setRegion(e.target.value); if(e.target.value === "qianwen") setWorkspace(""); }}>
        {provider === "qwen" && <option value="qianwen">千问 AI 平台</option>}
        <option value="cn">{provider === "qwen" ? "百炼 · 北京" : "中国"}</option>
        {provider !== "qwen" ? <option value="global">国际</option> : <><option value="sg">百炼 · 新加坡</option><option value="us">百炼 · 弗吉尼亚</option><option value="jp">百炼 · 东京</option></>}
      </select></label>}
      {provider === "qwen" && region !== "qianwen" && <label>工作空间 ID<input className="input" aria-label="千问工作空间 ID" placeholder="北京 / 新加坡可留空使用旧域名" value={workspace} maxLength={63} disabled={busy || !ready} onChange={e => setWorkspace(e.target.value)}/></label>}
      <label className="agent-provider-key">{hasKey ? "替换密钥" : "API Key"}<input className="input" type="password" aria-label={`${providerAccountNames[provider]} API Key`} autoComplete="off" spellCheck={false} value={key} placeholder={hasKey ? "输入新 Key 后保存" : "输入 API Key"} disabled={busy || !ready} onChange={e => setKey(e.target.value)}/></label>
      <div className="uc-actions"><button className="btn btn-primary btn-sm" disabled={busy || !ready || !key.trim()} onClick={() => void run("save")}>保存密钥</button>
      <button className="btn btn-danger btn-sm" disabled={busy || !ready || !hasKey} onClick={() => void run("delete")}>删除密钥</button></div>
    </div>
    {provider === "glm" && <p className="d">中国和国际使用各自平台签发的 Key。</p>}
    {provider === "qwen" && <p className="d">地域需与 Key 一致。此处不使用阿里云 AccessKey 或 Token Plan Key。</p>}
    <div className="agent-provider-fields agent-provider-test" hidden={!hasKey}><label>测试模型<input className="input" aria-label="测试模型 ID" value={model} disabled={busy} onChange={e => setModel(e.target.value)}/></label><button className="btn btn-soft btn-sm" disabled={busy || !validModelId(model.trim(),provider)} onClick={() => void run("test")}>测试调用（计费）</button></div>
    <p className="d uc-form-status" role="status">{message || (!ready && busy ? "读取配置中…" : "")}</p>
  </div>;
}
export function AgentProviderSettings({ initialProvider }: { initialProvider?: AgentProvider }) {
  const [provider, setProvider] = useState<AgentProvider>(() => initialProvider ?? loadAgentOptions().provider ?? "deepseek");
  return <div className="settings-list"><div className="agent-provider-tabs" role="group" aria-label="配置 API 服务商">{AGENT_PROVIDERS.map(p => <button className={"btn btn-sm " + (provider === p.id ? "btn-primary" : "btn-ghost")} aria-pressed={provider === p.id} key={p.id} onClick={() => setProvider(p.id)}>{providerAccountNames[p.id]}</button>)}</div><ProviderForm key={provider} provider={provider}/></div>;
}
