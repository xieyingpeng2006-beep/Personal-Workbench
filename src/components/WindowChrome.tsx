import { useLocale } from "../lib/locale";
import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon } from "../lib/icons";
import { isMacOS } from "../lib/platform";
import "../styles/windowChrome.css";

/** Borderless, normally maximized window: Windows still owns the work area/taskbar. */
export function WindowChrome() {
  const { t: ui } = useLocale();
  const [native] = useState(() => isTauri() && !isMacOS() ? getCurrentWindow() : null);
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
    <div className="window-drag-region" title={ui("拖动窗口，双击最大化或还原", "Drag window or double-click to maximize or restore")} onMouseDown={event => {
      if (event.button !== 0) return;
      void run(() => event.detail === 2 ? native.toggleMaximize() : native.startDragging());
    }}/>
    <div className="window-controls chrome-surface" role="group" aria-label={ui("窗口控制", "Window controls")}>
      <button aria-label={ui("最小化窗口", "Minimize window")} title={ui("最小化", "Minimize")} onClick={() => void run(() => native.minimize())}><Icon name="minimize" size={14} /></button>
      <button aria-label={maximized ? ui("还原窗口", "Restore window") : ui("最大化窗口", "Maximize window")} title={maximized ? ui("还原", "Restore") : ui("最大化", "Maximize")} onClick={() => void run(() => native.toggleMaximize())}><Icon name={maximized ? "restore" : "maximize"} size={14} /></button>
      <button className="window-close" aria-label={ui("关闭窗口", "Close window")} title={ui("关闭窗口", "Close window")} onClick={() => void run(() => native.close())}><Icon name="close" size={14} /></button>
    </div>
    {error && <div className="window-error" role="alert">{error}</div>}
  </div>;
}
