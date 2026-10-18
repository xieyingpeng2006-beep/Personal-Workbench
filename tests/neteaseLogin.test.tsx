import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { musicService } from "../src/lib/music/service";
import { useNeteaseLogin, type NeteaseLoginState } from "../src/hooks/useNeteaseLogin";
import { MusicAccounts } from "../src/components/music/MusicAccounts";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../src/lib/music/service", () => ({ musicService: { accountCommitted: vi.fn() } }));
let notify: (event: { payload: NeteaseLoginState }) => void;
const stop = vi.fn();
const snapshot = (phase: NeteaseLoginState["phase"], sequence: number, sessionId = "test-session"): NeteaseLoginState => ({ sessionId, sequence, phase });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listen).mockImplementation(async (_event, callback) => { notify = callback; return stop; });
  vi.mocked(invoke).mockImplementation(async command => command === "open_netease_login_webview" ? snapshot("waiting", 1) : undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
function Harness() {
  const login = useNeteaseLogin();
  return <MusicAccounts statuses={{ netease: { status: "unconfigured" } }} inputs={{ netease: "" }} busy={null} onInput={vi.fn()} onSave={vi.fn()} onVerify={vi.fn()} login={login.state} onOpenLogin={() => void login.open()} onCancelLogin={() => void login.cancel()} />;
}
it("opens official login, locks manual saving, lights success only after saved and invalidates once", async () => {
  render(<Harness />); await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /打开官方登录窗口/ })); });
  expect(invoke).toHaveBeenCalledWith("open_netease_login_webview");
  expect(screen.getByText("等待扫码中…")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /返回官方登录窗口/ })); });
  expect(screen.getByText("等待扫码中…")).toBeTruthy();
  expect((screen.getByRole("button", { name: "保存", exact: true }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { notify({ payload: snapshot("saving", 2) }); });
  expect(screen.getByText("正在保存账号…")).toBeTruthy(); expect(musicService.accountCommitted).not.toHaveBeenCalled();
  await act(async () => { notify({ payload: snapshot("saved", 3) }); notify({ payload: snapshot("saved", 3) }); notify({ payload: snapshot("waiting", 1) }); });
  expect(screen.getByText("登录会话已保存").classList.contains("account-success")).toBe(true);
  expect(musicService.accountCommitted).toHaveBeenCalledExactlyOnceWith("netease");
  expect(screen.queryByText("等待扫码中…")).toBeNull();
});
it("cancels exact session, shows failures and restores manual fallback", async () => {
  render(<Harness />); await act(async () => {});
  await act(async () => { notify({ payload: snapshot("waiting", 1) }); });
  vi.mocked(invoke).mockResolvedValueOnce(snapshot("cancelled", 2));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "取消登录" })); });
  expect(invoke).toHaveBeenCalledWith("cancel_netease_login", { sessionId: "test-session" });
  await act(async () => { notify({ payload: { ...snapshot("error", 3), message: "账号保存失败，请重试" } }); });
  expect(screen.getByText("账号保存失败，请重试")).toBeTruthy();
  expect((screen.getByRole("button", { name: "保存", exact: true }) as HTMLButtonElement).disabled).toBe(false);
  expect(musicService.accountCommitted).not.toHaveBeenCalled();
});
it("restores saved state after reopening and releases polling and listeners", async () => {
  vi.useFakeTimers(); vi.mocked(invoke).mockResolvedValue(snapshot("saved", 4));
  const view = render(<Harness />); await act(async () => {});
  expect(screen.getByText("登录会话已保存")).toBeTruthy();
  view.unmount(); const calls = vi.mocked(invoke).mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(vi.mocked(invoke).mock.calls.length).toBe(calls); expect(stop).toHaveBeenCalledOnce();
});
it("keeps unsupported platforms visual only and supports disabling connectors", async () => {
  render(<Harness />); await act(async () => {});
  const platform = within(screen.getByRole("navigation", { name: "音乐平台" }));
  fireEvent.click(platform.getByRole("button", { name: /QQ 音乐/ }));
  expect(screen.getByText("暂不支持")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "显示节点连线" }));
  expect((document.querySelector(".account-connector") as HTMLElement).style.visibility).toBe("hidden");
  expect(invoke).not.toHaveBeenCalledWith("open_netease_login_webview");
});
it("newer manual clear removes the saved green state", async () => {
  render(<Harness />); await act(async () => {});
  await act(async () => { notify({ payload: snapshot("saved", 2) }); notify({ payload: snapshot("idle", 3) }); });
  expect(screen.queryByText("登录会话已保存")).toBeNull(); expect(screen.getByText("未登录")).toBeTruthy();
});
