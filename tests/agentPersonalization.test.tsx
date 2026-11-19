import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentProfileSettings } from "../src/components/AgentProfileSettings";
import { DEFAULT_AGENT_PROFILE, parseAgentProfile, profileSystem, useAgentProfile } from "../src/lib/agentProfile";
import { readAgentProfile, writeAgentProfile, listMemory, saveMemory, editMemory, deleteMemory } from "../src/lib/db";
import { AGENT_OPTIONS_KEY, loadAgentOptions, loadProviderOptions, knownModel, modelOptions, upgradedOptions } from "../src/lib/agentModels";
vi.mock("../src/lib/db", () => ({ readAgentProfile:vi.fn(), writeAgentProfile:vi.fn(), listMemory:vi.fn(), saveMemory:vi.fn(), editMemory:vi.fn(), deleteMemory:vi.fn() }));
beforeEach(() => { localStorage.clear(); vi.resetAllMocks(); vi.mocked(readAgentProfile).mockResolvedValue(null); vi.mocked(listMemory).mockResolvedValue([]); });
afterEach(cleanup);
it("defaults every verified provider to low and migrates old native-default preferences", () => {
  for (const provider of ["deepseek", "kimi", "glm", "qwen"] as const) {
    const initial = loadProviderOptions(provider);
    expect(initial.effort).toBe("low");
    localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({...initial, effort:"none", preset:"default"}));
    expect(loadAgentOptions().effort).toBe("low");
  }
  const unknown = modelOptions({provider:"kimi", model:"kimi-k3.1-pro",effort:"max"},knownModel("unverified-custom","kimi"));
  expect(unknown.effort).toBe("none");
  expect(modelOptions({...unknown,effort:"max"},knownModel("kimi-k3.1-pro","kimi")).effort).toBe("low");
});
it("gives the model detailed runtime identity without inventing missing metadata or sending avatar bytes", () => {
  const prompt = profileSystem({...DEFAULT_AGENT_PROFILE,name:"小蓝",avatar:"private-image",instructions:"先说结论",memoryEnabled:false}, {provider:"kimi",model:"kimi-k3.1-pro",effort:"low"},knownModel("kimi-k3.1-pro","kimi"));
  for (const value of ["小蓝","Kimi","kimi-k3.1-pro","1000000","low","先说结论","记忆已关闭","不得编造"]) expect(prompt).toContain(value);
  expect(prompt).not.toContain("private-image");
  expect(profileSystem(DEFAULT_AGENT_PROFILE,{provider:"qwen",model:"qwen3.8-flash",effort:"low"},knownModel("qwen3.8-flash","qwen"))).toContain('"contextTokens":"未公布"');
  expect(parseAgentProfile(JSON.stringify({avatar:"https://remote/avatar",name:""}))).toEqual(DEFAULT_AGENT_PROFILE);
});
it("waits for database initialization and refreshes both panels only after a durable profile change", async () => {
  const {result,rerender}=renderHook(({initializing})=>useAgentProfile(initializing),{initialProps:{initializing:true}});
  expect(readAgentProfile).not.toHaveBeenCalled();
  rerender({initializing:false}); await waitFor(()=>expect(result.current.ready).toBe(true));
  vi.mocked(readAgentProfile).mockResolvedValue(JSON.stringify({...DEFAULT_AGENT_PROFILE,name:"小蓝"}));
  act(()=>window.dispatchEvent(new Event("wb-agent-profile-changed")));
  await waitFor(()=>expect(result.current.profile.name).toBe("小蓝"));
});
it("retains customization on save failure, then saves name, instructions and memory preference together", async () => {
  render(<AgentProfileSettings profile={DEFAULT_AGENT_PROFILE} onClose={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText("助手名字"),{target:{value:"小蓝"}});
  fireEvent.change(screen.getByLabelText("默认要求"),{target:{value:"优先使用中文"}});
  fireEvent.click(screen.getByLabelText("使用长期记忆"));
  vi.mocked(writeAgentProfile).mockRejectedValueOnce(Error("disk full"));
  fireEvent.click(screen.getByRole("button",{name:"保存设置"}));
  await screen.findByRole("alert");
  expect((screen.getByLabelText("助手名字") as HTMLInputElement).value).toBe("小蓝");
  fireEvent.click(screen.getByRole("button",{name:"保存设置"}));
  await screen.findByText("助手设置已保存");
  expect(JSON.parse(vi.mocked(writeAgentProfile).mock.calls.at(-1)![0])).toMatchObject({name:"小蓝",instructions:"优先使用中文",memoryEnabled:false});
});
it("allows manual memory CRUD and keeps failed deletion reviewable", async () => {
  vi.mocked(listMemory).mockResolvedValue([{id:"m1",content:"喜欢中文",created_at:1}]);
  render(<AgentProfileSettings profile={DEFAULT_AGENT_PROFILE} onClose={vi.fn()}/>);
  fireEvent.click(screen.getByRole("button",{name:"记忆管理"})); await screen.findByText("喜欢中文");
  fireEvent.click(screen.getByRole("button",{name:"编辑记忆 喜欢中文"}));
  fireEvent.change(screen.getByLabelText("记忆内容"),{target:{value:"喜欢简短中文"}});
  fireEvent.click(screen.getByRole("button",{name:"保存记忆"})); await screen.findByText("记忆已保存");
  expect(editMemory).toHaveBeenCalledWith("m1","喜欢简短中文","chat");
  fireEvent.change(screen.getByLabelText("记忆内容"),{target:{value:"使用 Windows"}});
  fireEvent.click(screen.getByRole("button",{name:"添加记忆"})); await waitFor(()=>expect(saveMemory).toHaveBeenCalledWith("使用 Windows","chat"));
  await waitFor(()=>expect((screen.getByRole("button",{name:"删除记忆 喜欢中文"}) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button",{name:"删除记忆 喜欢中文"})); expect(deleteMemory).not.toHaveBeenCalled();
  vi.mocked(deleteMemory).mockRejectedValueOnce(Error("disk full"));
  fireEvent.click(screen.getByRole("button",{name:"确认删除"})); await screen.findByRole("alert"); expect(screen.getByText("喜欢中文")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"确认删除"})); await screen.findByText("记忆已删除"); expect(screen.queryByText("喜欢中文")).toBeNull();
});

it("retains unsupported model defaults on reload and preserves explicit effort during automatic family upgrades",()=>{
  localStorage.setItem(AGENT_OPTIONS_KEY,JSON.stringify({model:"deepseek-chat",effort:"none",preset:"default"}));
  expect(loadAgentOptions().effort).toBe("none");
  const newer={...knownModel("glm-5.3","glm"),id:"glm-5.4"};
  expect(upgradedOptions({provider:"glm",model:"glm-5.3",effort:"high"},[newer],[])).toMatchObject({model:"glm-5.4",effort:"high"});
});
