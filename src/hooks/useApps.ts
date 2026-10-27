import { useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppEntry, AppSortScope, DEFAULT_APPS, loadApps, reorderApps, saveApps } from "../lib/apps";
import { newId } from "../lib/constants";

export function useApps(showToast: (message: string) => void) {
  const [apps, setApps] = useState<AppEntry[]>(loadApps);
  const current = useRef(apps);
  const change = useCallback((update: (list: AppEntry[]) => AppEntry[]) => {
    const next = update(current.current);
    if (next === current.current) return true;
    try { saveApps(next); } catch { showToast("应用保存失败：本地存储空间不足或不可用，原设置已保留"); return false; }
    current.current = next;
    setApps(next);
    return true;
  }, [showToast]);
  const add = useCallback((app: Omit<AppEntry, "id">) => change((list) => [...list, { ...app, id: newId() }]), [change]);
  const update = useCallback((app: AppEntry) => change((list) => list.map((item) => item.id === app.id
    ? { ...app, appOrder: item.category === app.category ? app.appOrder : undefined } : item)), [change]);
  const remove = useCallback((id: string) => change((list) => list.filter((item) => item.id !== id)), [change]);
  const toggleStar = useCallback((id: string) => change((list) => list.map((item) => item.id === id ? { ...item, star: !item.star, favoriteOrder: undefined } : item)), [change]);
  const reorder = useCallback((id: string, overId: string, scope: AppSortScope) =>
    change(list => reorderApps(list, id, overId, scope)), [change]);
  const resetOrder = useCallback((scope: "apps" | "favorites") => change(list => list.map(app => scope === "favorites"
    ? { ...app, favoriteOrder: undefined } : { ...app, appOrder: undefined })), [change]);
  const move = useCallback((id: string, direction: -1 | 1) => change(list => {
    const index = list.findIndex(item => item.id === id), nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= list.length) return list;
    const next = [...list];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    const affected = new Set([next[index].category, next[nextIndex].category]);
    return next.map((app, order) => affected.has(app.category) ? { ...app, appOrder: order } : app);
  }), [change]);
  const launch = useCallback((app: AppEntry) => {
    const builtin = DEFAULT_APPS.some(item => item.id === app.id && item.target === app.target && item.name === app.name);
    void invoke("launch_app", { target: app.target, localName: builtin ? app.name : null }).catch((error) => showToast("启动失败：" + String(error)));
  }, [showToast]);
  return { apps, add, update, remove, toggleStar, move, reorder, resetOrder, launch };
}
export type AppsController = ReturnType<typeof useApps>;
