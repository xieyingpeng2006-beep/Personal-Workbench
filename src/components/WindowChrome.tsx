import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "../styles/windowChrome.css";

/** Borderless, normally maximized window: Windows still owns the work area/taskbar. */
export function WindowChrome() {
  const [native] = useState(() => isTauri() ? getCurrentWindow() : null);
  const [maximized, setMaximized] = useState(true);
  const [error, setError] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    if (!native) return;
    document.documentElement.classList.add("desktop-window");
    let active = true;
    const sync = () => { void native.isMaximized().then(value => { if (active) setMaximized(value); }).catch(() => {}); };
    sync();
    const listener = native.onResized(sync);
    void listener.catch(() => {});
    return () => {
      active = false;
      document.documentElement.classList.remove("desktop-window");
      void listener.then(unlisten => unlisten()).catch(() => {});
    };
  }, [native]);
  if (!native) return null;
  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setError("");
    try { await action(); setMaximized(await native.isMaximized()); }
    catch { setError("窗口操作失败，请重试"); }
    finally { pending.current = false; }
  };
  return <div className="window-chrome">
    <div className="window-drag-region" title="拖动窗口，双击最大化或还原" onMouseDown={event => {
      if (event.button !== 0) return;
      void run(() => event.detail === 2 ? native.toggleMaximize() : native.startDragging());
    }}/>
    <div className="window-controls chrome-surface" role="group" aria-label="窗口控制">
      <button aria-label="最小化窗口" title="最小化" onClick={() => void run(() => native.minimize())}><svg viewBox="0 0 16 16"><path d="M3 8h10"/></svg></button>
      <button aria-label={maximized ? "还原窗口" : "最大化窗口"} title={maximized ? "还原" : "最大化"} onClick={() => void run(() => native.toggleMaximize())}><svg viewBox="0 0 16 16">{maximized ? <path d="M5 5V3h8v8h-2M3 5h8v8H3z"/> : <path d="M3 3h10v10H3z"/>}</svg></button>
      <button className="window-close" aria-label="关闭窗口" title="关闭窗口" onClick={() => void run(() => native.close())}><svg viewBox="0 0 16 16"><path d="m3 3 10 10M3 13 13 3"/></svg></button>
    </div>
    {error && <div className="window-error" role="alert">{error}</div>}
  </div>;
}
