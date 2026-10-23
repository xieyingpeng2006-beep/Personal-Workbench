import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { musicService } from "../lib/music/service";
export interface NeteaseLoginState {
  sessionId: string; sequence: number;
  phase: "idle" | "opening" | "waiting" | "saving" | "saved" | "cancelled" | "error" | "timeout";
  message?: string;
}
const idle: NeteaseLoginState = { sessionId: "", sequence: 0, phase: "idle" };
export function useNeteaseLogin(platform: "netease" | "kugou" | "qqmusic" = "netease") {
  const [state, setState] = useState(idle);
  const current = useRef(idle), mounted = useRef(false), handled = useRef(""), requesting = useRef(false);
  const accept = (value: NeteaseLoginState | undefined) => {
    if (!value || value.sequence <= current.current.sequence) return;
    current.current = value;
    if (value.phase === "saved" && handled.current !== value.sessionId) {
      handled.current = value.sessionId; musicService.accountCommitted(platform);
    }
    if (mounted.current) setState(value);
  };
  useEffect(() => {
    mounted.current = true;
    let active = true, unlisten: (() => void) | undefined;
    const read = () => { void invoke<NeteaseLoginState>(`${platform}_login_status`).then(value => { if (active) accept(value); }).catch(() => {}); };
    void listen<NeteaseLoginState>(`${platform}-login-state`, event => { if (active) accept(event.payload); }).then(stop => { if (active) { unlisten = stop; read(); } else stop(); }).catch(read);
    const timer = setInterval(read, 2000);
    return () => { active = false; mounted.current = false; clearInterval(timer); unlisten?.(); };
  }, []);
  const open = async () => {
    if (requesting.current) return;
    requesting.current = true;
    if (mounted.current && !["waiting", "saving"].includes(current.current.phase)) setState({ ...current.current, phase: "opening" });
    try {
      const value = await invoke<NeteaseLoginState>(`open_${platform}_login_webview`);
      accept(value);
      if (mounted.current) setState(current.current);
    }
    catch { if (mounted.current) setState({ ...current.current, phase: "error", message: "登录窗口打开失败，请重试" }); }
    finally { requesting.current = false; }
  };
  const cancel = async () => {
    try { accept(await invoke<NeteaseLoginState>(`cancel_${platform}_login`, { sessionId: current.current.sessionId })); }
    catch { if (mounted.current) setState(value => ({ ...value, message: "暂时无法关闭登录窗口，请重试" })); }
  };
  return { state, open, cancel };
}
