import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AGENT_OPTIONS_KEY, FALLBACK_MODELS, loadAgentOptions, parseAgentModels, type AgentOptions } from "../lib/agentModels";

export function useAgentModels(hasKey: boolean, showToast: (message: string) => void) {
  const [options, setOptions] = useState(loadAgentOptions);
  const [models, setModels] = useState(FALLBACK_MODELS);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const epoch = useRef(0);
  const refresh = async () => {
    const id = ++epoch.current;
    if (!hasKey) return;
    setRefreshing(true);
    try {
      const result = parseAgentModels(await invoke("deepseek_models"));
      if (epoch.current === id) { setModels(result); setError(""); }
    } catch {
      if (epoch.current === id) setError("模型目录暂未刷新，保留当前选择");
    } finally { if (epoch.current === id) setRefreshing(false); }
  };
  useEffect(() => {
    void refresh();
    // Refresh on returning after an hour; the stable Flash alias updates server-side immediately.
    let refreshedAt = Date.now();
    const focus = () => { if (Date.now() - refreshedAt > 3600000) { refreshedAt = Date.now(); void refresh(); } };
    window.addEventListener("focus", focus);
    return () => { epoch.current++; window.removeEventListener("focus", focus); };
  }, [hasKey]);
  const choose = (next: AgentOptions) => {
    try { localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify(next)); setOptions(next); }
    catch { showToast("模型偏好保存失败，已保留原设置"); }
  };
  return { options, models, error, refreshing, refresh, choose };
}
