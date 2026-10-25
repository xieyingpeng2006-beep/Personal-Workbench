import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import type { AccountStatus } from "../src/lib/music/types";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
let statuses: Record<string,AccountStatus>;
beforeEach(()=>{
  vi.resetModules(); vi.resetAllMocks();
  statuses={netease:{status:"unconfigured"},kugou:{status:"unconfigured"},qqmusic:{status:"unconfigured"}};
  vi.mocked(invoke).mockImplementation(async(command,args)=>{
    const platform=String(args?.platform);
    if(command==="music_account_status") return statuses[platform];
    if(command==="set_music_cookie") { statuses[platform]={status:args?.cookie ? "verifying" : "unconfigured",configured:!!args?.cookie};return; }
    if(command==="music_verify_account") { statuses[platform]={status:"verifying",configured:true};return; }
  });
});
afterEach(()=>{cleanup();vi.useRealTimers();});
it("keeps login and membership separate and never invents regular membership", async () => {
  vi.useFakeTimers(); statuses.netease={status:"verified",configured:true}; await mount();
  const platform=screen.getByRole("button",{name:/网易云音乐/});
  expect(within(platform).getByText("已登录")).toBeTruthy();
  expect(within(platform).getByLabelText("会员等级：待确认")).toBeTruthy();
  statuses.netease={status:"verified",configured:true,membership:"vip"};
  await act(async()=>{await vi.advanceTimersByTimeAsync(800);});
  expect(within(platform).getByLabelText("会员等级：VIP")).toBeTruthy();
  statuses.netease={status:"unconfigured",configured:false,membership:"vip"};
  await act(async()=>{await vi.advanceTimersByTimeAsync(800);});
  expect(within(platform).getByText("未登录")).toBeTruthy();
  expect(within(platform).queryByText("VIP")).toBeNull();
});
async function mount() {
  const {useMusicAccounts}=await import("../src/hooks/useMusicAccounts");
  const {MusicAccounts}=await import("../src/components/music/MusicAccounts");
  const {useState}=await import("react");
  const toast=vi.fn();
  function Harness(){
    const accounts=useMusicAccounts(true,toast),[inputs,setInputs]=useState({netease:"",kugou:"",qqmusic:""});
    return <>{accounts.error&&<div role="alert">{accounts.error}</div>}<MusicAccounts {...accounts} inputs={inputs}
      onInput={(platform,value)=>setInputs(old=>({...old,[platform]:value}))}
      onSave={(platform,clear)=>{void accounts.save(platform,inputs[platform],clear);}}
      onVerify={platform=>{void accounts.verify(platform);}} /></>;
  }
  const view=render(<Harness/>);await act(async()=>{});return {toast,...view};
}
it.each(["网易云"])("%s saves malformed nonempty credentials before verification, retains input and fails gently",async(label)=>{
  vi.useFakeTimers();const {toast}=await mount();
  const row=within(screen.getByLabelText(`${label}账号`));
  fireEvent.change(row.getByDisplayValue(""),{target:{value:"tracking=one; token=old; token=new"}});
  await act(async()=>{fireEvent.click(row.getByText("保存"));});
  expect(invoke).toHaveBeenCalledWith("set_music_cookie",expect.objectContaining({cookie:"tracking=one; token=old; token=new"}));
  expect(row.getByText("验证中…")).toBeTruthy();expect((row.getByText("保存") as HTMLButtonElement).disabled).toBe(true);
  const platform="netease";
  statuses[platform]={status:"unverified",configured:true,failure_code:"NOT_LOGGED_IN"};
  await act(async()=>{await vi.advanceTimersByTimeAsync(800);});
  expect(row.getByText("已保存 · 需重新登录")).toBeTruthy();expect(screen.queryByRole("alert")).toBeNull();
  expect((row.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值") as HTMLInputElement).value).toContain("token=new");
  expect(toast).toHaveBeenCalledWith("登录凭证无效或已过期，请打开官方登录窗口重新登录");
});
it("background success and explicit revalidation update the green tag without saving again",async()=>{
  vi.useFakeTimers();statuses.netease={status:"unverified",configured:true};await mount();
  const row=within(screen.getByLabelText("网易云账号"));
  await act(async()=>{fireEvent.click(row.getByText("重新验证"));});
  expect(row.getByText("验证中…")).toBeTruthy();statuses.netease={status:"verified",configured:true};
  await act(async()=>{await vi.advanceTimersByTimeAsync(800);});
  expect(row.getByText("已验证 · 账号有效").classList.contains("on")).toBe(true);
  expect(vi.mocked(invoke).mock.calls.filter(([name])=>name==="set_music_cookie")).toHaveLength(0);
});
it("a real storage failure keeps the previous verified state and input",async()=>{
  statuses.netease={status:"verified",configured:true};await mount();const row=within(screen.getByLabelText("网易云账号"));
  fireEvent.change(row.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值"),{target:{value:"new"}});
  vi.mocked(invoke).mockRejectedValueOnce("[storage] disk full");
  await act(async()=>{fireEvent.click(row.getByText("保存"));});
  expect(row.getByText("已验证 · 账号有效")).toBeTruthy();expect(screen.getByRole("alert").textContent).toContain("disk full");
});
it("unmount stops account polling without cancelling an already committed credential write",async()=>{
  vi.useFakeTimers();const {unmount}=await mount();const count=vi.mocked(invoke).mock.calls.length;unmount();
  await vi.advanceTimersByTimeAsync(2000);expect(invoke).toHaveBeenCalledTimes(count);
});
it("checks all platforms with the panel closed and releases the maintenance view timer", async()=>{
  vi.useFakeTimers();
  const {useMusicAccounts}=await import("../src/hooks/useMusicAccounts");
  function Harness(){const accounts=useMusicAccounts(false);return <span>{accounts.statuses.qqmusic.status}</span>;}
  const view=render(<Harness/>);await act(async()=>{});
  statuses.qqmusic={status:"unverified",configured:true,failure_code:"NOT_LOGGED_IN"};
  await act(async()=>{await vi.advanceTimersByTimeAsync(60_100);});
  expect(screen.getByText("unverified")).toBeTruthy();
  const calls=vi.mocked(invoke).mock.calls.filter(([name])=>name==="music_account_status");
  for(const platform of ["netease","kugou","qqmusic"]) expect(calls.filter(([,args])=>args?.platform===platform)).toHaveLength(2);
  view.unmount();const count=vi.mocked(invoke).mock.calls.length;
  await vi.advanceTimersByTimeAsync(120_000);expect(invoke).toHaveBeenCalledTimes(count);
});
it("network failure stays unverified and never asks for a new login",async()=>{
  statuses.netease={status:"unverified",configured:true,failure_code:"NETWORK_TIMEOUT"};await mount();
  expect(screen.getByText("已保存/未验证")).toBeTruthy();
  expect(screen.queryByText("需登录")).toBeNull();
});
