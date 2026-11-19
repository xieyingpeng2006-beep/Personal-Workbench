import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AgentProviderSettings } from "../src/components/AgentProviderSettings";
import { AGENT_OPTIONS_KEY, FALLBACK_MODELS, MODEL_CATALOG_CACHE_KEY, loadAgentOptions, loadAgentCatalog, parseAgentModels, supportsOptions } from "../src/lib/agentModels";
import { useAgentModels } from "../src/hooks/useAgentModels";
import { activeAgentProvider, isCliAgentProvider, saveAgentAccess } from "../src/lib/agentProviders";
import { loadUsageModelLabels, quotaMembership, usageIdentity } from "../src/lib/usageCenter";
vi.mock("@tauri-apps/api/core", () => ({invoke:vi.fn()}));
beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks();
  vi.mocked(invoke).mockImplementation(async command => command === "has_api_key" ? false : command === "llm_provider_config" ? {region:"cn",workspace:""} : FALLBACK_MODELS);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("labels confirmed memberships and keeps CLI usage under its provider", () => {
  expect(quotaMembership("codex", {status:"ok", plan:{tier:"plus"}})).toBe("Plus");
  expect(quotaMembership("codex", {status:"ok", plan:{tier:"pro"}})).toBe("Pro");
  expect(quotaMembership("codex", {status:"ok", plan:{tier:"Ultra"}})).toBe("Ultra");
  expect(quotaMembership("grok", {status:"ok", plan:{name:"SuperGrok Heavy"}})).toBe("SuperGrok Heavy");
  expect(quotaMembership("glm", {status:"ok", plan:{name:"Coding Plan Lite"}})).toBe("Coding Plan Lite");
  expect(quotaMembership("codex", {status:"ok", plan:{tier:"free"}})).toBeUndefined();
  expect(quotaMembership("grok", {status:"ok", plan:{tier:"unknown"}})).toBeUndefined();
  expect(quotaMembership("codex", {status:"unauthorized", plan:{tier:"plus"}})).toBeUndefined();
  expect(usageIdentity("codex/gpt-example")).toEqual({provider:"codex", name:"gpt-example"});
  expect(usageIdentity("grok/grok-build")).toEqual({provider:"grok", name:"grok-build"});
  expect(usageIdentity("grok-cursor/grok-4.7")).toEqual({provider:"grok", name:"grok-4.7"});
});

it("opens saved Cursor selections under Grok and preserves its account-managed effort", () => {
  localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({ provider: "grok-cursor", model: "grok-4.7", effort: "none" }));
  const models = [{ id: "grok-4.7", cli_route: "cursor" }];
  localStorage.setItem(MODEL_CATALOG_CACHE_KEY, JSON.stringify({ grok: { models } }));
  expect(loadAgentOptions()).toEqual({ provider: "grok", model: "grok-4.7", effort: "none", preset: "default" });
  expect(loadAgentCatalog("grok")[0].effort.supported_levels).toEqual([]);
});

it("switches one ChatGPT supplier between its saved subscription and API models", async () => {
  localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({ provider: "codex", model: "gpt-6.1-sol", effort: "ultra" }));
  vi.mocked(invoke).mockResolvedValue([{ id: "gpt-6.1-sol" }]);
  const { result } = renderHook(() => useAgentModels(false, vi.fn()));
  await waitFor(() => expect(result.current.refreshing).toBe(false));
  expect(result.current.options.effort).toBe("ultra");
  act(() => saveAgentAccess({ codex: "api", grok: "subscription" }));
  expect(result.current.options).toMatchObject({ provider: "openai", model: "gpt-5.4-mini", effort: "low" });
  expect(result.current.allModels.some(model => model.provider === "codex")).toBe(false);
  act(() => result.current.choose({ provider: "openai", model: "gpt-5.4-mini", effort: "medium" }));
  act(() => saveAgentAccess({ codex: "subscription", grok: "subscription" }));
  expect(result.current.options).toMatchObject({ provider: "codex", model: "gpt-6.1-sol", effort: "ultra" });
  act(() => saveAgentAccess({ codex: "api", grok: "subscription" }));
  expect(result.current.options.effort).toBe("medium");
});

it("keeps Gemini API-only across subscription preferences", async () => {
  expect(isCliAgentProvider("gemini")).toBe(false);
  expect(activeAgentProvider("gemini", { codex: "subscription", grok: "subscription" })).toBe("gemini");
  expect(activeAgentProvider("gemini", { codex: "api", grok: "api" })).toBe("gemini");
  render(<AgentProviderSettings initialProvider="gemini" />);
  await waitFor(() => expect((screen.getByLabelText("Gemini API Key") as HTMLInputElement).disabled).toBe(false));
  expect(screen.getByText(/Gemini 仅使用 Google AI Studio 签发的 API Key/)).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: /Base URL/ })).toBeNull();
});

it("tests and saves the chosen third-party protocol without attaching it to other providers", async () => {
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === "has_api_key") return true;
    if (command === "llm_provider_config") return { region: "cn", workspace: "", baseUrl: "https://gateway.example/v1" };
    return "连接成功";
  });
  render(<AgentProviderSettings initialProvider="custom" />);
  const protocol = await screen.findByLabelText("接口协议") as HTMLSelectElement;
  await waitFor(() => expect(protocol.disabled).toBe(false));
  expect(protocol.value).toBe("chat_completions");
  fireEvent.change(screen.getByLabelText("测试模型 ID"), { target: { value: "sample-model" } });
  fireEvent.change(protocol, { target: { value: "responses" } });
  fireEvent.change(screen.getByLabelText("第三方 API Key"), { target: { value: "fixture-draft-key" } });
  fireEvent.click(screen.getByRole("button", { name: /测试调用/ }));
  await screen.findByText(/连接成功/);
  expect(invoke).toHaveBeenCalledWith("test_connection", expect.objectContaining({ draft: {
    baseUrl: "https://gateway.example/v1", key: "fixture-draft-key", protocol: "responses",
  } }));
  fireEvent.change(screen.getByLabelText("第三方 API Key"), { target: { value: "" } });
  fireEvent.change(protocol, { target: { value: "messages" } });
  expect((screen.getByRole("button", { name: /测试调用/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "保存接口协议" }));
  await screen.findByText("已保存接口协议，继续使用原密钥");
  expect(invoke).toHaveBeenCalledWith("save_api_key", expect.objectContaining({ provider: "custom", key: "", protocol: "messages" }));
  fireEvent.click(screen.getByRole("button", { name: "Gemini", exact: true }));
  expect(screen.queryByLabelText("接口协议")).toBeNull();
});

it.each([["ChatGPT", "openai", "gpt-5.4-mini"], ["Grok", "xai", "grok-4.7"], ["Gemini", "gemini", "gemini-3.8-flash"]] as const)(
  "tests a draft %s key without saving it",
  async (name, provider, model) => {
    vi.mocked(invoke).mockImplementation(async command => {
      if (command === "has_api_key") return false;
      if (command === "llm_provider_config") return { region: "cn", workspace: "" };
      return "连接成功";
    });
    render(<AgentProviderSettings initialProvider={provider} />);
    const input = screen.getByLabelText(name + " API Key");
    await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(input, { target: { value: "draft-fixture-key" } });
    fireEvent.click(screen.getByRole("button", { name: "测试调用（计费）" }));
    await screen.findByText(/连接成功/);
    expect(invoke).toHaveBeenCalledWith("test_connection", {
      options: { provider, model, effort: "low" },
      draft: { key: "draft-fixture-key" },
    });
    expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "save_api_key")).toBe(false);
    expect((input as HTMLInputElement).value).toBe("draft-fixture-key");
  }
);

it.each([["codex", "gpt-6.1-sol", "GPT-6.1 Sol", "gpt-6-luna"], ["grok", "grok-4.7", "Grok 4.7", "grok-4.6"]] as const)(
  "loads concrete %s models independently from login and preserves the reference catalog on failure",
  async (provider, id, name, otherId) => {
    const cliDefault = { id: "cli-default", name: "CLI 默认模型" };
    localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({ provider, model: cliDefault.id, effort: "none" }));
    localStorage.setItem(MODEL_CATALOG_CACHE_KEY, JSON.stringify({ [provider]: { models: [cliDefault] } }));
    expect(loadAgentCatalog(provider)).toEqual(expect.arrayContaining([expect.objectContaining({ id, name })]));
    vi.mocked(invoke).mockResolvedValueOnce([cliDefault]);
    const { result } = renderHook(() => useAgentModels(false, vi.fn()));
    await waitFor(() => expect(result.current.error).toContain("参考型号"));
    expect(result.current.models).toEqual(expect.arrayContaining([expect.objectContaining({ id, name })]));
    expect(result.current.options.model).toBe(id);
    expect(invoke).toHaveBeenCalledWith("deepseek_models", { provider });
    vi.mocked(invoke).mockResolvedValueOnce([cliDefault, ...(provider === "grok" ? [] : [{ id, name: id }]), { id: otherId }, { id: "custom-model", name: "Custom model" }]);
    await act(async () => { await result.current.refresh(); });
    expect(result.current.models.map(model => model.id)).toEqual([id, otherId]);
    expect(result.current.error).toBe("");
  },
);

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

it("uses catalog names for all built-in providers in the model picker and usage ledger", () => {
  localStorage.setItem(MODEL_CATALOG_CACHE_KEY, JSON.stringify({deepseek:{models:[{id:"deepseek-flash",name:"DeepSeek-V4.1-Flash"}]}}));
  const {result, unmount} = renderHook(() => useAgentModels(false, vi.fn()));
  act(() => { expect(result.current.addCustom("deepseek-flash", "个人别名")).toBe(true); });
  const labels = loadUsageModelLabels();
  for (const [provider, id] of [
    ["deepseek", "deepseek-flash"], ["kimi", "kimi-k3.1-pro"], ["glm", "glm-5.3-flash"], ["qwen", "qwen3.8-flash"],
  ]) {
    const model = result.current.allModels.find(item => item.provider === provider && item.id === id);
    expect(model?.name).toBe(labels(provider === "deepseek" ? id : `${provider}/${id}`));
    expect(model?.name).not.toBe(id);
  }
  expect(labels("deepseek-flash")).toBe("DeepSeek-V4.1-Flash");
  expect(labels("qwen/legacy-unknown")).toBe("legacy-unknown");
  unmount();
});

it("tests draft or saved third-party credentials and shares saved model edits with Chat and Work", async () => {
  const {result, unmount} = renderHook(() => useAgentModels(false, vi.fn()));
  render(<AgentProviderSettings initialProvider="custom" />);
  const url = screen.getByLabelText("第三方 API Base URL");
  const key = screen.getByLabelText("第三方 API Key");
  const testModel = screen.getByLabelText("测试模型 ID") as HTMLInputElement;
  const test = screen.getByRole("button", {name:"测试调用（计费）"}) as HTMLButtonElement;
  await waitFor(() => expect((url as HTMLInputElement).disabled).toBe(false));
  expect(test.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", {name:"添加模型"}));
  fireEvent.change(screen.getByLabelText("模型 ID"), {target:{value:"gateway/model:free"}});
  fireEvent.change(screen.getByLabelText("显示名称（可选）"), {target:{value:"网关模型"}});
  fireEvent.click(screen.getByRole("button", {name:"保存模型"}));
  expect(testModel.value).toBe("gateway/model:free");
  expect(result.current.allModels.find(model => model.provider === "custom")?.name).toBe("网关模型");
  fireEvent.change(url, {target:{value:"https://gateway.example/v1"}});
  fireEvent.change(key, {target:{value:"synthetic-draft-key"}});
  vi.mocked(invoke).mockResolvedValueOnce("连接成功");
  await act(async () => { fireEvent.click(test); });
  const options = {provider:"custom", model:"gateway/model:free", effort:"none"};
  expect(invoke).toHaveBeenLastCalledWith("test_connection", {options, draft:{baseUrl:"https://gateway.example/v1", key:"synthetic-draft-key"}});
  expect(screen.getByText("未配置")).toBeTruthy();
  expect(JSON.stringify(localStorage)).not.toContain("synthetic-draft-key");
  vi.mocked(invoke).mockResolvedValueOnce(null);
  await act(async () => { fireEvent.click(screen.getByRole("button", {name:"保存密钥"})); });
  vi.mocked(invoke).mockResolvedValueOnce("连接成功");
  await act(async () => { fireEvent.click(test); });
  expect(invoke).toHaveBeenLastCalledWith("test_connection", {options});
  fireEvent.change(url, {target:{value:"https://different.example/v1"}});
  expect(test.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", {name:"编辑模型 网关模型"}));
  fireEvent.change(screen.getByLabelText("显示名称（可选）"), {target:{value:"已改名"}});
  fireEvent.click(screen.getByRole("button", {name:"保存模型"}));
  expect(result.current.allModels.find(model => model.provider === "custom")?.name).toBe("已改名");
  act(() => { result.current.choose({provider:"custom", model:"gateway/model:free", effort:"none"}); });
  fireEvent.click(screen.getByRole("button", {name:"删除模型 已改名"}));
  expect(result.current.models).toEqual([]);
  unmount();
});
