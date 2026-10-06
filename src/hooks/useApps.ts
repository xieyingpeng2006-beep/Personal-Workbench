import { useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppEntry, loadApps, saveApps } from "../lib/apps";

export function useApps(showToast: (message: string) => void) {
  const [apps, setApps] = useState<AppEntry[]>(loadApps);
  const current = useRef(apps);
  const change = useCallback((update: (list: AppEntry[]) => AppEntry[]) => {
    const next = update(current.current);
    saveApps(next);
    current.current = next;
    setApps(next);
  }, []);
  const add = useCallback((app: Omit<AppEntry, "id">) => change((list) => [...list, { ...app, id: "app" + Date.now().toString(36) }]), [change]);
  const update = useCallback((app: AppEntry) => change((list) => list.map((item) => item.id === app.id ? app : item)), [change]);
  const remove = useCallback((id: string) => change((list) => list.filter((item) => item.id !== id)), [change]);
  const toggleStar = useCallback((id: string) => change((list) => list.map((item) => item.id === id ? { ...item, star: !item.star } : item)), [change]);
  const launch = useCallback((app: AppEntry) => {
    void invoke("launch_app", { target: app.target, localName: app.name }).catch((error) => showToast("启动失败：" + String(error)));
  }, [showToast]);
  return { apps, add, update, remove, toggleStar, launch };
}
export type AppsController = ReturnType<typeof useApps>;
