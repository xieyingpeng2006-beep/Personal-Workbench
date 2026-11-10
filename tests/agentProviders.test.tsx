import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AgentProviderSettings } from "../src/components/AgentProviderSettings";
import { AGENT_OPTIONS_KEY, FALLBACK_MODELS, loadAgentOptions, parseAgentModels, supportsOptions } from "../src/lib/agentModels";
import { useAgentModels } from "../src/hooks/useAgentModels";
vi.mock("@tauri-apps/api/core", () => ({invoke:vi.fn()}));
beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks();
  vi.mocked(invoke).mockImplementation(async command => command === "has_api_key" ? false : command === "llm_provider_config" ? {region:"cn",workspace:""} : FALLBACK_MODELS);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("persists external provider identity and does not invent effort or context capabilities", () => {
  localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({provider:"qwen",model:"qwen3.8-flash",effort:"high"}));
  const options = loadAgentOptions();
  expect(options).toEqual({provider:"qwen",model:"qwen3.8-flash",effort:"high"});
  const models = parseAgentModels([{id:"qwen3.8-flash"},{id:"text-embedding-v3"},{id:"https://bad"}],"qwen");
  expect(models).toHaveLength(1); expect(models[0].context_length).toBeUndefined();
  expect(supportsOptions(models[0],options)).toBe(true);
  expect(models[0].effort.wire_levels?.high).toBe("medium");
  expect(supportsOptions(parseAgentModels([{id:"qwen-custom"}],"qwen")[0],{...options,effort:"high"})).toBe(false);
  localStorage.setItem(AGENT_OPTIONS_KEY,JSON.stringify({model:"deepseek-chat",effort:"none"}));
  expect(loadAgentOptions()).toEqual({model:"deepseek-chat",effort:"none"});
  localStorage.setItem(AGENT_OPTIONS_KEY,JSON.stringify({...options,provider:"unknown"}));
  expect(loadAgentOptions().model).toBe("deepseek-flash");
});

it("isolates pending catalog responses when changing providers and retains manual IDs on failure", async () => {
  let finish!: (data: unknown) => void;
  vi.mocked(invoke).mockImplementation(command => command === "deepseek_models" ? new Promise(resolve => {finish=resolve;}) : Promise.resolve(false));
  const {result}=renderHook(()=>useAgentModels(true,vi.fn()));
  const old = finish;
  act(()=>result.current.choose({provider:"kimi",model:"kimi-k3.1-pro",effort:"none"}));
  await act(async()=>{old(FALLBACK_MODELS);});
  expect(result.current.models.some(m=>m.id.startsWith("deepseek"))).toBe(false);
  await act(async()=>{finish([{id:"kimi-next",name:"Next"}]);});
  expect(result.current.models.some(m=>m.name==="Next")).toBe(true);
  vi.mocked(invoke).mockRejectedValue(Error("offline"));
  act(()=>result.current.choose({provider:"kimi",model:"kimi-custom",effort:"none"}));
  await act(async()=>{await result.current.refresh();});
  expect(result.current.options.model).toBe("kimi-custom");
  expect(result.current.models.some(m=>m.id==="kimi-custom")).toBe(true);
});

it("keeps a failed key save in the password field and changes configured state only after durable success", async () => {
  render(<AgentProviderSettings/>);
  fireEvent.click(screen.getByRole("button",{name:"月之暗面Kimi",exact:true}));
  const input = await screen.findByLabelText("月之暗面Kimi API Key");
  await waitFor(()=>expect((input as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(input,{target:{value:"synthetic-test-key"}});
  vi.mocked(invoke).mockRejectedValueOnce(Error("disk full"));
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"保存密钥"})));
  expect((input as HTMLInputElement).value).toBe("synthetic-test-key");
  expect(screen.getByText("未配置")).toBeTruthy();
  vi.mocked(invoke).mockResolvedValueOnce(null);
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"保存密钥"})));
  expect(invoke).toHaveBeenLastCalledWith("save_api_key",{provider:"kimi",key:"synthetic-test-key",region:"cn",workspace:""});
  expect((input as HTMLInputElement).value).toBe("");
  expect(screen.getByText("已配置")).toBeTruthy();
  expect(JSON.stringify(localStorage)).not.toContain("synthetic-test-key");
});

it("does not show one provider's late status in another and saves Qwen workspace settings independently", async () => {
  let finish!: (data: unknown) => void;
  vi.mocked(invoke).mockImplementation(async (command,args) => {
    const p=(args as {provider:string}).provider;
    if(command==="has_api_key" && p==="deepseek") return new Promise(resolve=>{finish=resolve;});
    if(command==="llm_provider_config") return {region:p==="qwen"?"qianwen":"cn",workspace:""};
    return false;
  });
  render(<AgentProviderSettings/>);
  fireEvent.click(screen.getByRole("button",{name:"千问Qwen",exact:true}));
  await waitFor(()=>expect((screen.getByLabelText("千问Qwen API Key") as HTMLInputElement).disabled).toBe(false));
  await act(async()=>{finish(true);});
  expect(screen.getByText("未配置")).toBeTruthy();
  expect(screen.queryByLabelText("千问工作空间 ID")).toBeNull();
  fireEvent.change(screen.getByLabelText("密钥地域"),{target:{value:"sg"}});
  fireEvent.change(screen.getByLabelText("千问工作空间 ID"),{target:{value:"ws-example"}});
  fireEvent.change(screen.getByLabelText("千问Qwen API Key"),{target:{value:"synthetic-qwen-key"}});
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"保存密钥"})));
  expect(invoke).toHaveBeenLastCalledWith("save_api_key",{provider:"qwen",region:"sg",workspace:"ws-example",key:"synthetic-qwen-key"});
});

it("saves a GLM international key with the selected region", async () => {
  render(<AgentProviderSettings initialProvider="glm" />);
  const input = await screen.findByLabelText("智谱GLM API Key");
  await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
  const region = screen.getByLabelText("密钥地域");
  expect(Array.from((region as HTMLSelectElement).options, option => option.text)).toEqual(["中国", "国际"]);
  fireEvent.change(region, { target: { value: "global" } });
  fireEvent.change(input, { target: { value: "synthetic-zai-key" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "保存密钥" })));
  expect(invoke).toHaveBeenLastCalledWith("save_api_key", { provider: "glm", key: "synthetic-zai-key", region: "global", workspace: "" });
});
