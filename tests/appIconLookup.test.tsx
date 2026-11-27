import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AppIconPicker } from "../src/components/AppIconPicker";
import { AppBrandIcon } from "../src/components/AppBrandIcon";
import { DEFAULT_APPS } from "../src/lib/apps";
import { appIconLookup } from "../src/lib/appIcons";
vi.mock("@tauri-apps/api/core",()=>({invoke:vi.fn(),isTauri:()=>true}));
afterEach(()=>{cleanup();vi.useRealTimers();vi.resetAllMocks();});
const data="data:image/png;base64,aGVsbG8=";
const app={id:"new",name:"Example",target:"https://example.com",category:"工具"};
it("debounces lookup, ignores previous targets and ignores results after closing",async()=>{
  vi.useFakeTimers();const requests:Array<(data:string)=>void>=[];
  vi.mocked(invoke).mockImplementation(()=>new Promise(resolve=>requests.push(resolve)));
  const onAutoChange=vi.fn(),onBusy=vi.fn();
  const props={onChange:vi.fn(),onAutoChange,onBusy,showToast:vi.fn()};
  const view=render(<AppIconPicker {...props} app={app}/>);
  await act(()=>vi.advanceTimersByTimeAsync(500));expect(invoke).toHaveBeenCalledTimes(1);
  view.rerender(<AppIconPicker {...props} app={{...app,target:"https://other.example.com"}}/>);
  await act(async()=>requests[0](data));expect(onAutoChange).not.toHaveBeenCalled();
  await act(()=>vi.advanceTimersByTimeAsync(500));await act(async()=>requests[1](data));
  expect(onAutoChange).toHaveBeenCalledWith(data,"https://other.example.com");
  view.rerender(<AppIconPicker {...props} app={{...app,target:"https://last.example.com"}}/>);
  await act(()=>vi.advanceTimersByTimeAsync(500));view.unmount();await act(async()=>requests[2](data));
  expect(onAutoChange).toHaveBeenCalledTimes(1);expect(onBusy).toHaveBeenLastCalledWith(false);
});
it("keeps uploads and valid cached icons offline, and falls back without blocking on errors",async()=>{
  const app = { id: "offline", name: "Offline", target: "https://offline.example.com", category: "工具" };
  const props={onChange:vi.fn(),onAutoChange:vi.fn(),onBusy:vi.fn(),showToast:vi.fn()};
  const view=render(<AppIconPicker {...props} app={{...app,iconData:data}}/>);
  await act(async()=>{});expect(invoke).not.toHaveBeenCalled();
  view.rerender(<AppIconPicker {...props} app={{...app,autoIconData:data,autoIconTarget:app.target}}/>);
  expect(invoke).not.toHaveBeenCalled();
  vi.mocked(invoke).mockRejectedValue(Error("offline"));view.rerender(<AppIconPicker {...props} app={app}/>);
  await screen.findByText(/暂时无法获取图标/);expect(props.onAutoChange).not.toHaveBeenCalled();
  await waitFor(() => expect(props.onBusy).toHaveBeenLastCalledWith(false));
});

it("resolves existing app rows without editing, shares the lookup, and prefers the installed shortcut over old web artwork", async () => {
  const doubao = DEFAULT_APPS.find(item => item.name === "豆包")!;
  const old = "data:image/png;base64,b2xk";
  vi.mocked(invoke).mockResolvedValueOnce(data);
  const entry = { ...doubao, autoIconData: old, autoIconTarget: doubao.target };
  const view = render(<><AppBrandIcon app={entry} /><AppBrandIcon app={entry} /></>);
  await waitFor(() => expect([...view.container.querySelectorAll("img")].map(img => img.src)).toEqual([data, data]));
  expect(invoke).toHaveBeenCalledExactlyOnceWith("application_icon", { target: doubao.target, localName: "豆包" });
});

it("allows an offline cache to be refreshed explicitly", async () => {
  const target = "https://refresh.example.com";
  const entry = { ...app, target, autoIconData: "data:image/png;base64,b2xk", autoIconTarget: target };
  const onAutoChange = vi.fn();
  vi.mocked(invoke).mockResolvedValueOnce(data);
  render(<AppIconPicker app={entry} onAutoChange={onAutoChange} onBusy={vi.fn()} onChange={vi.fn()} showToast={vi.fn()} />);
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "重新识别图标" }));
  await waitFor(() => expect(onAutoChange).toHaveBeenCalledWith(data, target));
});

it("prefers a known installed app for custom site entries, using the origin rather than the typed app name", () => {
  const entry = { ...app, name: "我的 AI 桌面", target: "https://www.workbuddy.cn/app" };
  expect(appIconLookup(entry)).toEqual({ target: entry.target, localName: "WorkBuddy" });
  expect(appIconLookup({ ...entry, name: "WorkBuddy", target: "https://workbuddy.cn.example.com/" }).localName).toBeUndefined();
  expect(appIconLookup({ ...entry, target: "https://workbuddy.cn:8443/" }).localName).toBeUndefined();
});
it("normalizes quoted executable paths and retries a failed lookup without editing the target",async()=>{
  vi.useFakeTimers();
  const props={onChange:vi.fn(),onAutoChange:vi.fn(),onBusy:vi.fn(),showToast:vi.fn()};
  vi.mocked(invoke).mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(data);
  render(<AppIconPicker {...props} app={{...app,target:'  "D:\\Workbuddy\\WorkBuddy.exe"  '}}/>);
  await act(()=>vi.advanceTimersByTimeAsync(500));
  expect(invoke).toHaveBeenLastCalledWith("application_icon",{target:"D:\\Workbuddy\\WorkBuddy.exe"});
  expect(props.onBusy).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole("button",{name:"重新识别图标"}));
  await act(()=>vi.advanceTimersByTimeAsync(500));
  expect(props.onAutoChange).toHaveBeenCalledWith(data,"D:\\Workbuddy\\WorkBuddy.exe");
});
