import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AgentStream, type ToolDoneResp } from "../src/lib/agentStream";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
const handlers = new Map<string, Set<(event: { payload: unknown }) => void>>();
const emit = (name: string, payload: unknown) => handlers.get(name)?.forEach((handler) => handler({ payload }));
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const callbacks = () => ({ delta: vi.fn(), done: vi.fn().mockResolvedValue(undefined), error: vi.fn() });
const complete = (requestId: string): ToolDoneResp => ({ requestId, content: "done", tool_calls: [], usage: { token_in: 1, token_out: 1 } });

beforeEach(() => {
  vi.resetAllMocks(); handlers.clear();
  vi.mocked(invoke).mockImplementation(async () => {});
  vi.mocked(listen).mockImplementation(async (name, handler) => {
    const listeners = handlers.get(name) || new Set();
    listeners.add(handler as (event: { payload: unknown }) => void);
    handlers.set(name, listeners);
    return () => { listeners.delete(handler as (event: { payload: unknown }) => void); };
  });
});
const requestIds = () => vi.mocked(invoke).mock.calls.filter(([name]) => name === "chat_stream").map(([, args]) => (args as { requestId: string }).requestId);

describe("Agent stream ownership", () => {
  it("routes an external provider through every tool round without DeepSeek effort parameters", async () => {
    const stream = new AgentStream();
    const options = {provider:"kimi" as const,model:"kimi-k3.1-pro",effort:"none" as const};
    stream.start([{role:"user",content:"hello"}],[],callbacks(),options); await flush();
    const id=requestIds()[0]; emit("agent-done",complete(id)); await flush();
    stream.start([{role:"tool",content:"result",tool_call_id:"test"}],[],callbacks(),options); await flush();
    const requests=vi.mocked(invoke).mock.calls.filter(([name])=>name==="chat_stream");
    expect(requests).toHaveLength(2);
    for(const [,args] of requests) expect(args).toEqual(expect.objectContaining({options}));
    stream.dispose();
  });
  it("isolates simultaneous views and rejects stale events after replacement", async () => {
    const left = new AgentStream(), right = new AgentStream();
    const first = callbacks(), second = callbacks(), replacement = callbacks();
    left.start([], [], first); right.start([], [], second);
    await flush();
    const [oldId, rightId] = requestIds();
    left.start([], [], replacement); await flush();
    const newId = requestIds()[2];
    emit("agent-delta", { requestId: oldId, delta: "old" });
    emit("agent-done", complete(oldId));
    emit("agent-error", { requestId: oldId, error: "old error" });
    emit("agent-delta", { requestId: rightId, delta: "right" });
    emit("agent-delta", { requestId: newId, delta: "new" });
    expect(first.delta).not.toHaveBeenCalled(); expect(first.done).not.toHaveBeenCalled(); expect(first.error).not.toHaveBeenCalled();
    expect(second.delta).toHaveBeenCalledWith("right");
    expect(replacement.delta).toHaveBeenCalledWith("new");
    expect(invoke).toHaveBeenCalledWith("cancel_request", { requestId: oldId });
    left.dispose(); right.dispose();
  });

  it("handles completion once and invalidates asynchronous tool continuations on cancel", async () => {
    const stream = new AgentStream(); const cb = callbacks();
    let resolve!: () => void; let current!: () => boolean;
    cb.done.mockImplementation(async (_result, guard) => { current = guard; await new Promise<void>((done) => { resolve = done; }); });
    stream.start([], [], cb); await flush();
    const [id] = requestIds();
    emit("agent-done", complete(id)); emit("agent-done", complete(id));
    expect(cb.done).toHaveBeenCalledOnce(); expect(current()).toBe(true);
    emit("agent-error", { requestId: id, error: "late terminal event" });
    expect(current()).toBe(true);
    expect(cb.error).not.toHaveBeenCalled();
    stream.cancel(); expect(current()).toBe(false);
    resolve(); await flush(); expect(cb.error).not.toHaveBeenCalled(); stream.dispose();
  });

  it("interrupts provider output and waits for the native request to release before continuing", async () => {
    let release!: () => void;
    vi.mocked(invoke).mockImplementation(name => name === "chat_stream" ? new Promise<void>(resolve => { release = resolve; }) : Promise.resolve());
    const stream = new AgentStream();
    const cb = callbacks();
    stream.start([], [], cb); await flush();
    const [id] = requestIds();
    const restarted = vi.fn();
    const interrupted = stream.interruptStreaming().then(restarted);
    expect(invoke).toHaveBeenCalledWith("cancel_request", { requestId: id });
    emit("agent-done", complete(id));
    emit("agent-delta", { requestId: id, delta: "stale" });
    await flush();
    expect(cb.done).not.toHaveBeenCalled();
    expect(cb.delta).not.toHaveBeenCalled();
    expect(restarted).not.toHaveBeenCalled();
    release(); await interrupted;
    expect(restarted).toHaveBeenCalledWith(true);
    stream.dispose();
  });

  it("waits for a stopped local request before an immediate retry, including cancelled waiting turns", async () => {
    let release!: () => void;
    const local = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    vi.mocked(invoke).mockImplementation(name => name === "local_chat_stream" ? local() : Promise.resolve());
    const stream = new AgentStream();
    const options = { model: "qwen3.5-2b-local", effort: "none" as const };
    stream.start([], [], callbacks(), options, undefined, 4096);
    await flush();
    stream.cancel();
    stream.start([], [], callbacks(), options, undefined, 4096);
    stream.cancel();
    stream.start([], [], callbacks(), options, undefined, 4096);
    await flush();
    expect(local).toHaveBeenCalledTimes(1);
    release();
    await flush(); await flush();
    expect(local).toHaveBeenCalledTimes(2);
    stream.dispose();
  });

  it("suppresses late promise rejection after cancellation and deduplicates error event/rejection", async () => {
    let reject!: (error: Error) => void;
    vi.mocked(invoke).mockImplementation((name) => name === "chat_stream" ? new Promise((_resolve, fail) => { reject = fail; }) : Promise.resolve());
    const stream = new AgentStream(); const cb = callbacks();
    stream.start([], [], cb); await flush(); const [id] = requestIds();
    emit("agent-error", { requestId: id, error: "parse error" });
    reject(new Error("parse error")); await flush();
    expect(cb.error).toHaveBeenCalledOnce();
    const next = callbacks(); stream.start([], [], next); await flush();
    stream.cancel(); reject(new Error("cancelled")); await flush();
    expect(next.error).not.toHaveBeenCalled(); stream.dispose();
  });

  it("cleans listeners which resolve after disposal and does not start HTTP early", async () => {
    const unlisten = vi.fn(); const registrations: (() => void)[] = [];
    vi.mocked(listen).mockImplementation(() => new Promise((resolve) => { registrations.push(() => resolve(unlisten)); }));
    const stream = new AgentStream(); stream.start([], [], callbacks());
    expect(invoke).not.toHaveBeenCalled(); stream.dispose();
    registrations.forEach((resolve) => resolve()); await flush();
    expect(unlisten).toHaveBeenCalledTimes(3); expect(invoke).not.toHaveBeenCalled();
  });
});
it("sends default low to IPC without UI-only preset metadata", async () => {
  const stream=new AgentStream(); stream.start([],[],callbacks()); await flush();
  const call=vi.mocked(invoke).mock.calls.find(([name])=>name==="chat_stream");
  expect(call?.[1]).toMatchObject({options:{model:"deepseek-flash",effort:"low"}});
  expect((call?.[1] as {options:unknown}).options).toEqual({model:"deepseek-flash",effort:"low"});
  stream.dispose();
});
