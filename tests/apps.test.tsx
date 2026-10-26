import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useApps } from "../src/hooks/useApps";
import { appCategories, categoryApps, favoriteApps, loadApps, reorderApps, type AppEntry } from "../src/lib/apps";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => { localStorage.clear(); vi.resetAllMocks(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("keeps rapid application edits and star changes in one persisted list", () => {
  const { result } = renderHook(() => useApps(vi.fn()));
  const item = result.current.apps[0];
  act(() => {
    result.current.update({ ...item, name: "修改名称" });
    result.current.toggleStar(item.id);
    result.current.remove(result.current.apps[1].id);
  });
  expect(result.current.apps[0].name).toBe("修改名称");
  expect(result.current.apps[0].star).toBe(true);
  expect(JSON.parse(localStorage.getItem("wb_apps")!)).toEqual(result.current.apps);
});

it("reports launcher failure through the shared callback", async () => {
  const toast = vi.fn(); vi.mocked(invoke).mockRejectedValue(new Error("missing executable"));
  const { result } = renderHook(() => useApps(toast));
  await act(async () => { result.current.launch(result.current.apps[0]); });
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("启动失败"));
});

it("persists custom artwork across remount and keeps old settings when storage is full", () => {
  const toast = vi.fn(), first = renderHook(() => useApps(toast));
  const app = first.result.current.apps[0], iconData = "data:image/png;base64,aGVsbG8=";
  act(() => { first.result.current.update({...app, iconData}); });
  first.unmount(); const next = renderHook(() => useApps(toast));
  expect(next.result.current.apps[0].iconData).toBe(iconData);
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(() => { throw Error("quota"); });
  act(() => { expect(next.result.current.update({...app, name:"changed"})).toBe(false); });
  expect(next.result.current.apps[0].name).toBe(app.name);
  expect(next.result.current.apps[0].iconData).toBe(iconData);
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("原设置已保留"));
});

const fixture: AppEntry[] = [
  { id: "a", name: "A", category: "影视", target: "a", star: true },
  { id: "b", name: "B", category: "音乐", target: "b", star: true },
  { id: "c", name: "C", category: "影视", target: "c", star: true },
  { id: "d", name: "D", category: "音乐", target: "d" },
];

it("defaults to Chinese pinyin / English initials, with case-insensitive and numeric tie breaking", () => {
  const list = ["网易云", "QQ音乐", "腾讯视频", "deepseek", "爱奇艺", "ChatGPT", "工具10", "工具2"]
    .map((name, i) => ({ id: String(i), name, category: "测试", target: name, star: true }));
  const names = ["爱奇艺", "ChatGPT", "deepseek", "工具2", "工具10", "QQ音乐", "腾讯视频", "网易云"];
  expect(categoryApps(list, "测试").map(app => app.name)).toEqual(names);
  expect(favoriteApps(list).map(app => app.name)).toEqual(names);
  expect(list[0].name).toBe("网易云");
});

it("resets each sorting surface independently and resumes alphabetical placement of new apps", () => {
  localStorage.setItem("wb_apps", JSON.stringify(fixture));
  const { result } = renderHook(() => useApps(vi.fn()));
  act(() => { result.current.reorder("c", "a", "favorites"); result.current.reorder("c", "a", { category: "影视" }); });
  act(() => { result.current.resetOrder("apps"); });
  expect(categoryApps(result.current.apps, "影视").map(app => app.id)).toEqual(["a", "c"]);
  expect(favoriteApps(result.current.apps).map(app => app.id)).toEqual(["c", "a", "b"]);
  act(() => { result.current.resetOrder("favorites"); result.current.add({ name: "AA", category: "影视", target: "new", star: true }); });
  expect(favoriteApps(loadApps()).map(app => app.name)).toEqual(["A", "AA", "B", "C"]);
  expect(categoryApps(loadApps(), "影视").map(app => app.name)).toEqual(["A", "AA", "C"]);
});

it("permutes only category slots and rejects stale or cross-category drop targets", () => {
  const next = reorderApps(fixture, "c", "a", { category: "影视" });
  expect(next.map(app => app.id)).toEqual(["c", "b", "a", "d"]);
  expect(appCategories(next)).toEqual(appCategories(fixture));
  expect(next[1]).toBe(fixture[1]); expect(next[3]).toBe(fixture[3]);
  expect(reorderApps(fixture, "c", "b", { category: "影视" })).toBe(fixture);
  expect(reorderApps(fixture, "gone", "a", "favorites")).toBe(fixture);
  expect(reorderApps(fixture, "a", "a", "favorites")).toBe(fixture);
});

it("persists independent favorites, survives reload and appends newly starred items", () => {
  localStorage.setItem("wb_apps", JSON.stringify(fixture));
  const { result } = renderHook(() => useApps(vi.fn()));
  act(() => { result.current.reorder("c", "a", "favorites"); });
  expect(result.current.apps.map(app => app.id)).toEqual(["a", "b", "c", "d"]);
  expect(favoriteApps(loadApps()).map(app => app.id)).toEqual(["c", "a", "b"]);
  act(() => { result.current.reorder("c", "a", { category: "影视" }); result.current.toggleStar("d"); });
  expect(favoriteApps(loadApps()).map(app => app.id)).toEqual(["c", "a", "b", "d"]);
  act(() => { result.current.toggleStar("c"); result.current.toggleStar("c"); });
  expect(favoriteApps(loadApps()).map(app => app.id)).toEqual(["a", "b", "c", "d"]);
});

it("keeps original order on storage failure and does not write for a no-op drop", () => {
  localStorage.setItem("wb_apps", JSON.stringify(fixture));
  const toast = vi.fn(), { result } = renderHook(() => useApps(toast));
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("quota"); });
  act(() => { expect(result.current.reorder("a", "a", "favorites")).toBe(true); });
  expect(write).not.toHaveBeenCalled();
  act(() => { expect(result.current.reorder("c", "a", "favorites")).toBe(false); });
  expect(favoriteApps(result.current.apps).map(app => app.id)).toEqual(["a", "b", "c"]);
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("原设置已保留"));
});
