import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WindowChrome } from "../src/components/WindowChrome";
const mock = vi.hoisted(() => ({
  native:true, maximized:true, resize:() => {},
  minimize:vi.fn(), close:vi.fn(), startDragging:vi.fn(), toggleMaximize:vi.fn(), unlisten:vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri:() => mock.native }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow:() => ({
  minimize:mock.minimize, close:mock.close, startDragging:mock.startDragging, toggleMaximize:mock.toggleMaximize,
  isMaximized:async () => mock.maximized,
  onResized:async (callback:() => void) => { mock.resize=callback; return mock.unlisten; },
}) }));
beforeEach(() => {
  vi.resetAllMocks(); mock.native=true; mock.maximized=true;
  mock.toggleMaximize.mockImplementation(async () => { mock.maximized=!mock.maximized; });
});
afterEach(cleanup);
it("uses native window actions, reflects external resize and cleans up its listener", async () => {
  const view=render(<WindowChrome/>);
  fireEvent.click(screen.getByRole("button",{name:"还原窗口"}));
  await screen.findByRole("button",{name:"最大化窗口"});
  mock.maximized=true; act(() => mock.resize());
  await screen.findByRole("button",{name:"还原窗口"});
  fireEvent.click(screen.getByRole("button",{name:"最小化窗口"}));
  await waitFor(() => expect(mock.minimize).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button",{name:"关闭窗口"}));
  await waitFor(() => expect(mock.close).toHaveBeenCalledOnce());
  view.unmount(); await waitFor(() => expect(mock.unlisten).toHaveBeenCalledOnce());
  expect(document.documentElement.classList.contains("desktop-window")).toBe(false);
});
it("keeps failed window actions retryable and does not expose native controls in a browser", async () => {
  mock.minimize.mockRejectedValueOnce(Error("failure"));
  const view=render(<WindowChrome/>);
  fireEvent.click(screen.getByRole("button",{name:"最小化窗口"}));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button",{name:"最小化窗口"}));
  await waitFor(() => expect(mock.minimize).toHaveBeenCalledTimes(2));
  view.unmount(); mock.native=false; render(<WindowChrome/>);
  expect(screen.queryByRole("group",{name:"窗口控制"})).toBeNull();
});
