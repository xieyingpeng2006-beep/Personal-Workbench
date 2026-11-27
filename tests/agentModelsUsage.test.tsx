import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AgentView } from "../src/components/views/AgentView";
import { AgentUsage } from "../src/components/AgentUsage";
import { AgentModelPicker } from "../src/components/AgentModelPicker";
import { AGENT_OPTIONS_KEY, FALLBACK_MODELS, loadAgentOptions, parseAgentModels, providerModels } from "../src/lib/agentModels";
import { fillUsageDays, usageWindow } from "../src/lib/agentUsage";
import { getUsageDashboard } from "../src/lib/db";
import type { ToolDoneResp } from "../src/lib/agentStream";
const stream = vi.hoisted(() => ({ start: vi.fn(), done: null as null | ((r: ToolDoneResp, current: () => boolean) => Promise<void>) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("../src/lib/agentStream", () => ({ AgentStream: class {
  start(history: unknown, tools: unknown, callbacks: { done: typeof stream.done }, options: unknown) { stream.start(history, tools, options); stream.done = callbacks.done; }
  cancel() {} dispose() {}
} }));
vi.mock("../src/lib/db", () => ({ readAgentProfile: vi.fn().mockResolvedValue(null), loadAgentSessions: vi.fn().mockResolvedValue([]), saveAgentSession: vi.fn().mockResolvedValue(undefined), listAgentActions: vi.fn().mockResolvedValue([]), listSessionMemory: vi.fn().mockResolvedValue([]), getUsageDashboard: vi.fn() }));
vi.mock("../src/components/PetOverlay", () => ({ PetOverlay: () => null, PetMenuPanel: () => null, petAnim: () => "", WHISPERS: [] }));
const state = { schedule: [], todo: [], txn: [], accounts: [], settings: { budget: 0, reduceTransparency: false, taskFile: "" } };
const dashboard = () => ({ week: { calls: 2, token_in: 100, token_out: 20 }, month: { calls: 4, token_in: 300, token_out: 40 }, total: { calls: 9, token_in: 1000, token_out: 500 }, days: fillUsageDays([{ day: "2026-10-26", calls: 2, token_in: 100, token_out: 20 }], "2026-10-26") });
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  localStorage.clear(); vi.clearAllMocks(); HTMLElement.prototype.scrollTo = vi.fn();
  vi.mocked(invoke).mockImplementation(async command => command === "deepseek_models" ? FALLBACK_MODELS : command === "has_api_key");
  vi.mocked(getUsageDashboard).mockResolvedValue(dashboard());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it("shows only the official label and toggles the custom model form without losing the draft", () => {
  render(<AgentModelPicker disabled={false} hasKey settings={{
    options:{model:"deepseek-flash",effort:"low"}, models:FALLBACK_MODELS,
    choose:vi.fn(), refresh:vi.fn(), refreshing:false, error:"",
  }}/>);
  fireEvent.click(screen.getByRole("button", {name:"模型与思考强度"}));
  fireEvent.click(screen.getByRole("button", {name:"选择模型"}));
  const official = screen.getByRole("button", {name:"DeepSeek-V4.1-Flash", exact:true});
  expect(official.textContent).toBe("DeepSeek-V4.1-Flash默认（low）");
  fireEvent.click(screen.getByRole("button", {name:"添加自定义模型"}));
  fireEvent.change(screen.getByRole("textbox", {name:"自定义模型 ID"}), {target:{value:"legacy-model"}});
  const collapse = screen.getByRole("button", {name:"收起", exact:true});
  expect(collapse.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(collapse);
  expect(screen.queryByRole("textbox", {name:"自定义模型 ID"})).toBeNull();
  const expand = screen.getByRole("button", {name:"添加自定义模型"});
  expect(expand.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(expand);
  expect((screen.getByRole("textbox", {name:"自定义模型 ID"}) as HTMLInputElement).value).toBe("legacy-model");
});
it("resets to the lowest supported effort when low is unavailable", () => {
  const choose=vi.fn();
  render(<AgentModelPicker disabled={false} hasKey settings={{options:{model:"legacy",effort:"none",preset:"default"},models:[{...FALLBACK_MODELS[0],id:"legacy",effort:{supported_levels:["high","max"]}}],choose,refresh:vi.fn(),refreshing:false,error:""}}/>);
  fireEvent.click(screen.getByRole("button",{name:"模型与思考强度"}));
  expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe("默认（high）");
  expect(screen.queryByText(/low 不可用|支持时/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"重置思考强度"}));
  expect(choose).toHaveBeenLastCalledWith({model:"legacy",effort:"high",preset:"default"});
});
it.each([["codex", "ChatGPT"], ["grok", "Grok"], ["deepseek", "深度求索DeepSeek"]] as const)("marks default effort for %s only in the detailed model list", (provider, name) => {
  const models = providerModels(provider);
  const mark = "默认（low）";
  const choose = vi.fn();
  render(<AgentModelPicker disabled={false} hasKey settings={{
    options: { provider, model: models[0].id, effort: "low", preset: "default" },
    models, choose, refresh: vi.fn(), refreshing: false, error: "",
  }}/>);
  fireEvent.click(screen.getByRole("button", { name: "模型与思考强度" }));
  expect(screen.getByText(name, { exact: true })).toBeTruthy();
  expect(screen.queryByText(/默认/)).toBeNull();
  expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe(mark);
  if (provider !== "deepseek") {
    fireEvent.keyDown(screen.getByRole("slider"), { key: "End" });
    expect(choose).toHaveBeenLastCalledWith({ provider, model: models[0].id, effort: provider === "codex" ? "ultra" : "xhigh" });
  }
  fireEvent.click(screen.getByRole("button", { name: "选择模型" }));
  expect(screen.getByRole("option", { name }).getAttribute("value")).toBe(provider);
  expect(screen.getAllByRole("option", { name: /grok/i })).toHaveLength(1);
  expect(screen.getByRole("button", { name: models[0].name }).querySelector(".agent-model-default-mark")?.textContent).toBe(mark);
  expect(screen.getByRole("button", { name: models[1].name }).querySelector(".agent-model-default-mark")?.textContent).toBe(mark);
});
it.each([
  ["low", "low", true], ["medium", "low", true], ["high", "high", true],
  ["xhigh", "high", true], ["max", "max", true], ["ultra", "max", true],
  ["xhigh", "max", false],
] as const)("keeps %s reasoning while using the %s palette", (effort, palette, hasHigherTier) => {
  const provider = hasHigherTier ? "codex" : "grok";
  const models = providerModels(provider);
  const choose = vi.fn();
  render(<AgentModelPicker disabled={false} hasKey settings={{
    options: { provider, model: models[0].id, effort },
    models, choose, refresh: vi.fn(), refreshing: false, error: "",
  }}/>);
  fireEvent.click(screen.getByRole("button", { name: "模型与思考强度" }));
  const panel = screen.getByRole("dialog");
  expect(panel.getAttribute("data-palette")).toBe(palette);
  expect(panel.getAttribute("data-effort")).toBe(effort);
  if (effort === "max") {
    expect(panel.getAttribute("data-animated")).toBe("false");
  }
  if (effort === "ultra") {
    expect(panel.getAttribute("data-animated")).toBe("true");
    expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe("Ultra");
    expect(within(panel).queryByText("Ultra", { exact: true })).toBeNull();
    expect(within(screen.getByRole("button", { name: "模型与思考强度" })).getByText("Ultra", { exact: true })).toBeTruthy();
  }
  fireEvent.click(screen.getByRole("button", { name: "切换闪电动效" }));
  expect(panel.getAttribute("data-lightning")).toBe("true");
  expect(panel.getAttribute("data-animated")).toBe("true");
  expect(panel.getAttribute("data-palette")).toBe(palette);
  if (effort === "max") {
    expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe("Max");
    fireEvent.click(screen.getByRole("button", { name: "切换闪电动效" }));
    expect(panel.getAttribute("data-animated")).toBe("false");
  }
  expect(choose).not.toHaveBeenCalled();
});
it("uses only supported slider levels, commits a drag on release and cancels interrupted drags", async () => {
  const choose = vi.fn();
  const settings = { options: { model: "deepseek-flash", effort: "low" as const, preset: "default" as const }, models: [{ ...FALLBACK_MODELS[0], effort: { supported_levels: ["low", "max"] } }], choose, refresh: vi.fn(), refreshing: false, error: "" };
  render(<AgentModelPicker settings={settings} disabled={false} hasKey />);
  const trigger = screen.getByRole("button", { name: "模型与思考强度" });
  fireEvent.click(trigger);
  const slider = screen.getByRole("slider");
  expect(slider.getAttribute("max")).toBe("2");
  vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({ left:0, width:232 } as DOMRect);
  fireEvent.pointerDown(slider, { button:0, pointerId:1, clientX:16 });
  fireEvent.pointerMove(slider, { pointerId:1, clientX:216 });
  expect(slider.getAttribute("aria-valuetext")).toBe("Max");
  expect(choose).not.toHaveBeenCalled();
  fireEvent.pointerUp(slider, { pointerId:1 });
  expect(choose).toHaveBeenCalledExactlyOnceWith({ model:"deepseek-flash", effort:"max" });
  choose.mockClear();
  fireEvent.pointerDown(slider, { button:0, pointerId:2, clientX:116 });
  fireEvent.pointerCancel(slider, { pointerId:2 });
  expect(choose).not.toHaveBeenCalled();
  expect(slider.getAttribute("aria-valuetext")).toBe("默认（low）");
  fireEvent.keyDown(slider, { key:"ArrowRight" });
  expect(choose).toHaveBeenLastCalledWith({ model:"deepseek-flash", effort:"low" });
  fireEvent.click(screen.getByRole("button", { name:"选择模型" }));
  fireEvent.keyDown(document, { key:"Escape" });
  expect(screen.getByRole("slider")).toBeTruthy();
  fireEvent.keyDown(document, { key:"Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
it("uses the stable Flash alias by default and rejects damaged saved preferences", () => {
  expect(loadAgentOptions()).toEqual({ model: "deepseek-flash", effort: "low", preset: "default" });
  localStorage.setItem(AGENT_OPTIONS_KEY, '{"model":"deepseek-flash","effort":"toString"}');
  expect(loadAgentOptions().effort).toBe("low");
  expect(() => parseAgentModels(true)).toThrow();
  expect(parseAgentModels([{ id: "deepseek-new-flash", name: "Next Flash", effort: { supported_levels: ["high", "invented"] }, input_modalities: ["text"] }])[0].effort.supported_levels).toEqual(["high"]);
});
it("uses local calendar days including today and fills missing dates across leap day", () => {
  const range = usageWindow(new Date(2024, 2, 1, 23, 59));
  expect(range.today).toBe("2024-03-01");
  expect(new Date(range.weekStart).getDate()).toBe(24);
  expect(new Date(range.monthStart).getDate()).toBe(1);
  expect(new Date(range.end).getDate()).toBe(2);
  const days = fillUsageDays([], range.today);
  expect(days).toHaveLength(30);
  expect(days.at(-2)?.day).toBe("2024-02-29");
  expect(days.every(d => !d.token_in && !d.token_out)).toBe(true);
});
it("shows exact period totals and 7/30 rectangular daily bars with accessible values", async () => {
  render(<AgentUsage revision={0} defaultOpen />);
  expect(await screen.findByText("1,500")).toBeTruthy();
  expect(screen.getByText("120")).toBeTruthy(); expect(screen.getByText("340")).toBeTruthy();
  expect(screen.getAllByRole("listitem")).toHaveLength(7);
  expect(screen.getByLabelText(/2026-10-26：输入 100/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "30 天" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(30);
  expect(screen.getByText(/不代表账户账单/)).toBeTruthy();
});
it("reports unavailable statistics rather than presenting fabricated zero usage", async () => {
  vi.mocked(getUsageDashboard).mockRejectedValueOnce(Error("database unavailable"));
  render(<AgentUsage revision={0} defaultOpen />);
  expect((await screen.findByRole("status")).textContent).toContain("用量读取失败");
  expect(screen.getAllByText("—")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByText("1,500")).toBeTruthy();
});
it("persists manual model/effort and preserves thinking context through a tool continuation", async () => {
  const toast = vi.fn();
  render(<AgentView state={state} createRecord={vi.fn()} removeRecord={vi.fn()} showToast={toast} runAgentAction={vi.fn()} undoAgentAction={vi.fn()} />);
  await screen.findByText("已连接");
  fireEvent.click(screen.getByRole("button", { name: "模型与思考强度" }));
  fireEvent.click(screen.getByRole("button", { name: "选择模型" }));
  fireEvent.click(screen.getByRole("button", { name: "DeepSeek-V4-Pro", exact: true }));
  fireEvent.change(screen.getByRole("slider", { name: "思考强度" }), { target: { value: "2" } });
  expect(loadAgentOptions()).toEqual({ model: "deepseek-v4-pro", effort: "high" });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "查询今天的安排" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
  expect(stream.start.mock.calls[0][2]).toEqual({ model: "deepseek-v4-pro", effort: "high" });
  expect((screen.getByRole("button", { name: "模型与思考强度" }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { await stream.done!({ requestId: "one", content: "", reasoning_content: "provider reasoning context", tool_calls: [{ id: "call", function: { name: "query_schedule", arguments: "{}" } }], usage: { token_in: 100, token_out: 20 } }, () => true); });
  expect(stream.start).toHaveBeenCalledTimes(2);
  expect(stream.start.mock.calls[1][0]).toContainEqual(expect.objectContaining({ role: "assistant", reasoning_content: "provider reasoning context" }));
  expect(stream.start.mock.calls[1][2]).toEqual({ model: "deepseek-v4-pro", effort: "high" });
  await act(async () => { await stream.done!({ requestId: "two", content: "完成", tool_calls: [], usage: { token_in: 50, token_out: 10 } }, () => true); });
  expect((screen.getByRole("button", { name: "模型与思考强度" }) as HTMLButtonElement).disabled).toBe(false);
});
it("keeps old model settings if saving fails and never executes truncated tool calls", async () => {
  const toast = vi.fn(), action = vi.fn();
  render(<AgentView state={state} createRecord={vi.fn()} removeRecord={vi.fn()} showToast={toast} runAgentAction={action} undoAgentAction={vi.fn()} />);
  await screen.findByText("已连接");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("quota"); });
  fireEvent.click(screen.getByRole("button", { name: "模型与思考强度" }));
  fireEvent.change(screen.getByRole("slider", { name: "思考强度" }), { target: { value: "3" } });
  expect(screen.getByRole("slider", { name: "思考强度" }).getAttribute("aria-valuetext")).toBe("默认（low）");
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("保留原设置"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "测试" } }); await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
  await act(async () => { await stream.done!({ requestId: "x", content: "", finish_reason: "length", tool_calls: [{ id: "cut", function: { name: "create_todo", arguments: "{" } }], usage: { token_in: 1, token_out: 2 } }, () => true); });
  expect(action).not.toHaveBeenCalled(); expect(await screen.findByText(/已达到单次输出上限/)).toBeTruthy();
  await waitFor(() => expect((screen.getByRole("button", { name: "发送", exact: true }) as HTMLButtonElement).disabled).toBe(false));
});
it("manual lightning at Max leaves effort unchanged; default and model switches clear it", () => {
  const choose=vi.fn();
  const settings={options:{model:"deepseek-flash",effort:"low" as "low"|"max"|"high",preset:"default" as const},models:FALLBACK_MODELS,choose,refresh:vi.fn(),refreshing:false,error:""};
  const view=render(<AgentModelPicker settings={settings} disabled={false} hasKey/>);
  fireEvent.click(screen.getByRole("button",{name:"模型与思考强度"}));
  const bolt=screen.getByRole("button",{name:"切换闪电动效"}) as HTMLButtonElement;
  expect(screen.getByRole("slider").getAttribute("max")).toBe("3");
  expect(bolt.disabled).toBe(true); fireEvent.click(bolt); expect(choose).not.toHaveBeenCalled();
  const atMax={...settings,options:{model:"deepseek-flash",effort:"max" as const}};
  view.rerender(<AgentModelPicker settings={atMax} disabled={false} hasKey/>);
  expect(bolt.disabled).toBe(false); expect(bolt.getAttribute("aria-pressed")).toBe("false");
  const originalStars=Array.from(view.container.querySelectorAll(".agent-power-stars>i"));
  expect(originalStars).toHaveLength(10);
  fireEvent.click(bolt); expect(bolt.getAttribute("aria-pressed")).toBe("true");
  const litStars=Array.from(view.container.querySelectorAll(".agent-power-stars>i"));
  expect(litStars).toHaveLength(15);
  expect(litStars.slice(0,10)).toEqual(originalStars);
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(bolt); expect(bolt.getAttribute("aria-pressed")).toBe("false");
  expect(Array.from(view.container.querySelectorAll(".agent-power-stars>i"))).toEqual(originalStars);
  fireEvent.click(bolt);
  view.rerender(<AgentModelPicker settings={settings} disabled={false} hasKey/>);
  expect(bolt.disabled).toBe(true); expect(bolt.getAttribute("aria-pressed")).toBe("false");
  view.rerender(<AgentModelPicker settings={atMax} disabled={false} hasKey/>);
  expect(bolt.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(bolt);
  view.rerender(<AgentModelPicker settings={{...atMax,options:{model:"deepseek-v4-pro",effort:"max"}}} disabled={false} hasKey/>);
  expect(bolt.getAttribute("aria-pressed")).toBe("false");
});
it("searches across providers without changing the current model until a result is selected",()=>{
  const choose=vi.fn();
  const target={...FALLBACK_MODELS[0],id:"other-model",name:"其他服务商模型",provider:"qwen" as const,custom:true};
  render(<AgentModelPicker settings={{options:{model:"deepseek-flash",effort:"high"},models:FALLBACK_MODELS,allModels:[...FALLBACK_MODELS.map(m=>({...m,provider:"deepseek" as const})),target],choose,refresh:vi.fn(),refreshing:false,error:""}} disabled={false} hasKey/>);
  fireEvent.click(screen.getByRole("button",{name:"模型与思考强度"}));fireEvent.click(screen.getByRole("button",{name:"选择模型",exact:true}));
  fireEvent.change(screen.getByLabelText("搜索模型"),{target:{value:"other-model"}});
  expect(choose).not.toHaveBeenCalled();
  const result = screen.getByRole("button", {name:"其他服务商模型", exact:true});
  expect(result.textContent).toBe("其他服务商模型默认（low）千问Qwen");
  fireEvent.click(screen.getByRole("button",{name:"其他服务商模型",exact:true}));
  expect(choose).toHaveBeenCalledWith({provider:"qwen",model:"other-model",effort:"low",preset:"default"});
});
it.each(["low", "high"] as const)("lightning enables Max-style animation at %s without changing effort even without Max support", effort => {
  const choose=vi.fn();
  const models=[{...FALLBACK_MODELS[0],effort:{supported_levels:["low", "high"] as ("low"|"high")[]}}];
  const settings={options:{model:models[0].id,effort},models,choose,refresh:vi.fn(),refreshing:false,error:""};
  const view=render(<AgentModelPicker settings={settings} disabled={false} hasKey/>);
  fireEvent.click(screen.getByRole("button",{name:"模型与思考强度"}));
  const bolt=screen.getByRole("button",{name:"切换闪电动效"}) as HTMLButtonElement;
  const dialog=screen.getByRole("dialog");
  const slider=screen.getByRole("slider");
  const value=slider.getAttribute("value");
  expect(bolt.disabled).toBe(false);
  expect(dialog.getAttribute("data-animated")).toBe("false");
  fireEvent.click(bolt);
  expect(bolt.getAttribute("aria-pressed")).toBe("true");
  expect(dialog.getAttribute("data-animated")).toBe("true");
  expect(dialog.querySelectorAll(".agent-power-stars>i")).toHaveLength(15);
  expect(dialog.getAttribute("data-max")).toBe("false");
  expect(slider.getAttribute("value")).toBe(value);
  expect(slider.getAttribute("aria-valuetext")).toBe(effort);
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(bolt);
  expect(dialog.getAttribute("data-animated")).toBe("false");
  expect(dialog.querySelectorAll(".agent-power-stars>i")).toHaveLength(10);
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(bolt);
  view.rerender(<AgentModelPicker settings={{...settings,options:{...settings.options,effort:effort === "low" ? "high" : "low"}}} disabled={false} hasKey/>);
  expect(bolt.getAttribute("aria-pressed")).toBe("false");
  expect(dialog.getAttribute("data-animated")).toBe("false");
});
it("distinguishes Default from low in saved preferences and migrates legacy off to default low", () => {
  localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({model:"deepseek-flash",effort:"none"}));
  expect(loadAgentOptions()).toEqual({model:"deepseek-flash",effort:"low",preset:"default"});
  localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({model:"deepseek-flash",effort:"low"}));
  expect(loadAgentOptions()).toEqual({model:"deepseek-flash",effort:"low"});
  const choose=vi.fn();
  render(<AgentModelPicker settings={{options:{model:"deepseek-flash",effort:"low"},models:FALLBACK_MODELS,choose,refresh:vi.fn(),refreshing:false,error:""}} disabled={false} hasKey/>);
  fireEvent.click(screen.getByRole("button",{name:"模型与思考强度"}));
  expect(screen.getByRole("slider").getAttribute("value")).toBe("1");
  fireEvent.click(screen.getByRole("button",{name:"重置思考强度"}));
  expect(choose).toHaveBeenLastCalledWith({model:"deepseek-flash",effort:"low",preset:"default"});
});
it("uses official names for every model without a manual refresh or instructional footer",()=>{
  const models=parseAgentModels([{...FALLBACK_MODELS[0],name:"DeepSeek-New-Flash"},{...FALLBACK_MODELS[1],name:"DeepSeek-New-Pro"}]);
  render(<AgentModelPicker settings={{options:loadAgentOptions(),models,choose:vi.fn(),refresh:vi.fn(),refreshing:false,error:""}} disabled={false} hasKey/>);
  expect(screen.getByRole("button",{name:"模型与思考强度"}).textContent).toContain("DeepSeek-New-Flash");
  fireEvent.click(screen.getByRole("button",{name:"模型与思考强度"}));
  expect(screen.queryByRole("button",{name:"刷新"})).toBeNull();
  expect(document.querySelector('.agent-power-note,.agent-power-captions,.agent-picker-footer')).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"选择模型"}));
  expect(screen.getByRole("button",{name:"DeepSeek-New-Flash"})).toBeTruthy();
  expect(screen.getByRole("button",{name:"DeepSeek-New-Pro"})).toBeTruthy();
});

it("keeps the picker open across native select focus loss and closes on keyboard focus outside",()=>{
  render(<><AgentModelPicker settings={{options:loadAgentOptions(),models:FALLBACK_MODELS,choose:vi.fn(),refresh:vi.fn(),refreshing:false,error:""}} disabled={false} hasKey/><button>outside</button></>);
  fireEvent.click(screen.getByRole("button",{name:"模型与思考强度"}));fireEvent.click(screen.getByRole("button",{name:"选择模型"}));
  fireEvent.blur(screen.getByLabelText("API 服务商"),{relatedTarget:null});
  expect(screen.getByRole("dialog",{name:"模型与思考设置"}).getAttribute("aria-hidden")).toBe("false");
  fireEvent.blur(screen.getByLabelText("API 服务商"),{relatedTarget:screen.getByRole("button",{name:"outside"})});
  expect(screen.queryByRole("dialog",{name:"模型与思考设置"})).toBeNull();
});
