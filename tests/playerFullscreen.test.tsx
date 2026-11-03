import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({
  isFullscreen: vi.fn(), setFullscreen: vi.fn(), onResized: vi.fn(),
  isMaximized: vi.fn(), maximize: vi.fn(), unmaximize: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native }));
import { usePlayerFullscreen } from "../src/hooks/usePlayerFullscreen";
let actual = false;
beforeEach(() => {
  vi.clearAllMocks(); actual = false;
  native.isFullscreen.mockImplementation(async () => actual);
  native.setFullscreen.mockImplementation(async (value: boolean) => { actual = value; });
  native.onResized.mockResolvedValue(vi.fn());
  native.isMaximized.mockResolvedValue(false);
  native.maximize.mockResolvedValue(undefined);
  native.unmaximize.mockResolvedValue(undefined);
});
afterEach(async () => { cleanup(); await act(async () => {}); });

it("uses the native window and restores its prior non-fullscreen state", async () => {
  const { result } = renderHook(() => usePlayerFullscreen(true));
  await act(async () => { await result.current.change(true); });
  expect(actual).toBe(true); expect(result.current.fullscreen).toBe(true);
  expect(document.fullscreenElement).toBeFalsy();
  await act(async () => { await result.current.change(false); });
  expect(actual).toBe(false); expect(result.current.fullscreen).toBe(false);
  expect(native.setFullscreen.mock.calls).toEqual([[true], [false]]);
});
it("does not undo fullscreen that existed before entering the player", async () => {
  actual = true;
  const { result } = renderHook(() => usePlayerFullscreen(true));
  await act(async () => { await result.current.change(true); await result.current.change(false); });
  expect(actual).toBe(true); expect(native.setFullscreen.mock.calls).toEqual([[true]]);
});
it("leaves maximized before entering fullscreen and restores it on exit", async () => {
  native.isMaximized.mockResolvedValue(true);
  const { result } = renderHook(() => usePlayerFullscreen(true));
  await act(async () => { await result.current.change(true); });
  expect(native.unmaximize).toHaveBeenCalledOnce();
  expect(native.unmaximize.mock.invocationCallOrder[0]).toBeLessThan(native.setFullscreen.mock.invocationCallOrder[0]);
  await act(async () => { await result.current.change(false); });
  expect(native.maximize).toHaveBeenCalledOnce();
  expect(native.maximize.mock.invocationCallOrder[0]).toBeGreaterThan(native.setFullscreen.mock.invocationCallOrder[1]);
});
it("restores maximization when native fullscreen entry fails", async () => {
  native.isMaximized.mockResolvedValue(true);
  native.setFullscreen.mockRejectedValueOnce(new Error("failed"));
  const { result } = renderHook(() => usePlayerFullscreen(true));
  await act(async () => { expect(await result.current.change(true)).toBe(false); });
  expect(native.maximize).toHaveBeenCalledOnce();
  expect(result.current.fullscreen).toBe(false);
});
it("queues close behind a delayed entry so it cannot leave the window fullscreen", async () => {
  let finish!: () => void;
  native.setFullscreen.mockImplementationOnce(() => new Promise<void>(resolve => { finish = () => { actual = true; resolve(); }; }));
  const { result } = renderHook(() => usePlayerFullscreen(true));
  let entering!: Promise<boolean>, closing!: Promise<boolean>;
  act(() => { entering = result.current.change(true); closing = result.current.change(false); });
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  await act(async () => { finish(); await entering; await closing; });
  expect(actual).toBe(false); expect(result.current.fullscreen).toBe(false);
});
it("keeps the existing mode on failure and permits retry", async () => {
  native.setFullscreen.mockRejectedValueOnce(new Error("denied"));
  const { result } = renderHook(() => usePlayerFullscreen(true));
  await act(async () => { expect(await result.current.change(true)).toBe(false); });
  expect(result.current.fullscreen).toBe(false); expect(result.current.error).toContain("无法进入");
  await act(async () => { await result.current.change(true); });
  native.setFullscreen.mockRejectedValueOnce(new Error("denied"));
  await act(async () => { expect(await result.current.change(false)).toBe(false); });
  expect(result.current.fullscreen).toBe(true);
  await act(async () => { await result.current.change(false); });
  expect(actual).toBe(false); expect(result.current.error).toBe("");
});
it("restores on external close and unmount, and follows an OS fullscreen exit", async () => {
  const { result, rerender, unmount } = renderHook(({ open }) => usePlayerFullscreen(open), { initialProps: { open: true } });
  await act(async () => { await result.current.change(true); });
  actual = false;
  await act(async () => { native.onResized.mock.calls[0][0](); });
  expect(result.current.fullscreen).toBe(false);
  await act(async () => { await result.current.change(true); });
  rerender({ open: false });
  await waitFor(() => expect(actual).toBe(false));
  rerender({ open: true });
  await act(async () => { await result.current.change(true); });
  unmount(); await waitFor(() => expect(actual).toBe(false));
});
