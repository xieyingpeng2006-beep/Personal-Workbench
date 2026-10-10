import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useApps } from "../src/hooks/useApps";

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
