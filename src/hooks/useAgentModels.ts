import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AGENT_OPTIONS_KEY, FALLBACK_MODELS, loadAgentOptions, parseAgentModels, type AgentOptions } from "../lib/agentModels";

export function useAgentModels(hasKey: boolean, showToast: (message: string) => void) {
  const [options, setOptions] = useState(loadAgentOptions);
  const [models, setModels] = useState(FALLBACK_MODELS);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const epoch = useRef(0);
  const inFlight = useRef(false);
  const refreshedAt = useRef(0);
  const refresh = async () => {
    if (!hasKey || inFlight.current) return;
    const id = ++epoch.current;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const result = parseAgentModels(await invoke("deepseek_models"));
      if (epoch.current === id) { setModels(result); setError(""); refreshedAt.current = Date.now(); }
    } catch {
      if (epoch.current === id) setError("模型目录暂未刷新，保留当前选择");
    } finally { if (epoch.current === id) { inFlight.current = false; setRefreshing(false); } }
  };
  useEffect(() => {
    void refresh();
    // All model names/capabilities follow the official catalog; selection is never changed silently.
    const focus = () => { if (Date.now() - refreshedAt.current >= 3600000) void refresh(); };
    const online = () => { void refresh(); };
    const timer = window.setInterval(focus, 3600000);
    window.addEventListener("focus", focus);
    window.addEventListener("online", online);
    return () => { epoch.current++; inFlight.current = false; window.clearInterval(timer); window.removeEventListener("focus", focus); window.removeEventListener("online", online); };
  }, [hasKey]);
  const choose = (next: AgentOptions) => {
    try { localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify(next)); setOptions(next); }
    catch { showToast("模型偏好保存失败，已保留原设置"); }
  };
  return { options, models, error, refreshing, refresh, choose };
}
