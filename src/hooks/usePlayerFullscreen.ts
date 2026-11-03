import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** Desktop fullscreen belongs to the native window, not WebView2's DOM surface. */
export function usePlayerFullscreen(open: boolean) {
  const [native] = useState(() => isTauri() ? getCurrentWindow() : null);
  const [fullscreen, setFullscreen] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false), active = useRef(false);
  const previous = useRef<{ fullscreen: boolean; maximized: boolean } | null>(null);
  const queue = useRef(Promise.resolve(true)), pending = useRef(0);
  const change = useCallback((next: boolean): Promise<boolean> => {
    pending.current++;
    const operation = queue.current.then(async () => {
      try {
        if (next !== active.current) {
          if (native) {
            if (next) {
              const before = { fullscreen: await native.isFullscreen(), maximized: await native.isMaximized() };
              if (!before.fullscreen) {
                // Tao's Windows borderless maximized client area is limited to rcWork,
                // even when the outer window is fullscreen. Leave maximized first.
                if (before.maximized) await native.unmaximize();
                try { await native.setFullscreen(true); }
                catch (error) {
                  if (before.maximized) await native.maximize();
                  throw error;
                }
              }
              previous.current = before;
            } else if (previous.current !== null) {
              await native.setFullscreen(previous.current.fullscreen);
              if (!previous.current.fullscreen && previous.current.maximized) await native.maximize();
              previous.current = null;
            }
          } else {
            if (next && !document.fullscreenElement) await document.documentElement.requestFullscreen();
            if (!next && document.fullscreenElement) await document.exitFullscreen();
          }
          active.current = next;
        }
        if (mounted.current) { setFullscreen(next); setError(""); }
        return true;
      } catch {
        if (mounted.current) setError(next ? "无法进入全屏，请重试" : "无法退出全屏，请重试");
        return false;
      } finally { pending.current--; }
    });
    queue.current = operation;
    return operation;
  }, [native]);

  useEffect(() => {
    mounted.current = true;
    const sync = async () => {
      if (pending.current || !active.current) return;
      const actual = native ? await native.isFullscreen() : !!document.fullscreenElement;
      if (mounted.current && !pending.current && !actual) {
        if (native && previous.current?.maximized && !previous.current.fullscreen) await native.maximize();
        active.current = false; previous.current = null; setFullscreen(false);
      }
    };
    const onChange = () => { void sync().catch(() => {}); };
    const listener = native?.onResized(onChange);
    void listener?.catch(() => {});
    if (!native) document.addEventListener("fullscreenchange", onChange);
    return () => {
      mounted.current = false;
      document.removeEventListener("fullscreenchange", onChange);
      void listener?.then(unlisten => unlisten()).catch(() => {});
      void change(false);
    };
  }, [native, change]);
  useEffect(() => { if (!open) void change(false); }, [open, change]);
  return { fullscreen, error, change };
}
