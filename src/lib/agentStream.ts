import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { DEFAULT_AGENT_OPTIONS, type AgentOptions } from "./agentModels";
import type { ResearchOptions } from "./agentResearch";
import { readLocalCompute } from "./localAgent";

export interface ToolCallRaw { id: string; function: { name: string; arguments: string } }
export interface ToolDoneResp {
  requestId: string;
  content: string;
  tool_calls: ToolCallRaw[];
  usage: { token_in: number; token_out: number } | null;
  reasoning_content?: string;
  finish_reason?: string;
  usage_warning?: string;
  model?: string;
  effort?: string;
  title?: string;
  annotations?: unknown;
  server_tool_calls?: unknown;
  protocol_context?: unknown;
}
type Callbacks = {
  delta: (text: string) => void;
  done: (result: ToolDoneResp, current: () => boolean) => Promise<void>;
  error: (error: unknown) => void;
};
type Active = { id: string; phase: "streaming" | "handling"; remote: boolean; callbacks: Callbacks; request?: Promise<void> };

/** Per-view event ownership prevents cross-talk between two Agent panels. */
export class AgentStream {
  private active: Active | null = null;
  private disposed = false;
  private unlisten: UnlistenFn[] = [];
  private ready: Promise<void>;
  private localRelease: Promise<void> = Promise.resolve();

  constructor() {
    const subscribe = async <T,>(name: string, handler: (payload: T) => void) => {
      const unlisten = await listen<T>(name, (event) => handler(event.payload));
      if (this.disposed) unlisten();
      else this.unlisten.push(unlisten);
    };
    this.ready = Promise.all([
      subscribe<{ requestId: string; delta: string }>("agent-delta", (event) => {
        const active = this.active;
        if (active?.id === event.requestId && active.phase === "streaming") active.callbacks.delta(event.delta);
      }),
      subscribe<ToolDoneResp>("agent-done", (event) => {
        const active = this.active;
        if (!active || active.id !== event.requestId || active.phase !== "streaming") return;
        active.phase = "handling";
        active.remote = false;
        const current = () => !this.disposed && this.active === active;
        void active.callbacks.done(event, current)
          .then(() => { if (current()) this.active = null; })
          .catch((error) => this.fail(active, error));
      }),
      subscribe<{ requestId: string; error: string; cancelled: boolean }>("agent-error", (event) => {
        const active = this.active;
        if (active?.id === event.requestId && active.phase === "streaming") this.fail(active, event.error);
      }),
    ]).then(() => {});
    // Start reports subscription failures; attaching a handler also covers idle views.
    void this.ready.catch(() => {});
  }

  private fail(active: Active, error: unknown): void {
    if (this.disposed || this.active !== active) return;
    this.active = null;
    active.callbacks.error(error);
  }

  start(messages: Record<string, unknown>[], tools: unknown[], callbacks: Callbacks, options: AgentOptions = DEFAULT_AGENT_OPTIONS, research?: ResearchOptions, localContext?: number): void {
    if (this.disposed) return;
    this.cancel();
    const active: Active = { id: crypto.randomUUID(), phase: "streaming", remote: false, callbacks };
    this.active = active;
    // UI preset distinguishes Default from explicit low; only real provider options cross IPC.
    const requestOptions = { ...(options.provider ? {provider:options.provider} : {}), model:options.model, effort:options.effort };
    // Subscribe first, then invoke: even a very fast backend cannot beat listeners.
    // A stopped local call, or a completed tool round, can still hold the native inference lock.
    const ready = localContext ? Promise.all([this.ready, this.localRelease]) : this.ready;
    active.request = ready.then(async () => {
      if (this.disposed || this.active !== active) return;
      active.remote = true;
      if (localContext) await invoke("local_chat_stream", { requestId: active.id, modelId: options.model, messages, tools, context: localContext, compute: readLocalCompute() });
      else await invoke("chat_stream", { requestId: active.id, messages, tools, options: requestOptions, ...(research ? { research } : {}) });
    }).catch((error) => { if (active.phase === "streaming") this.fail(active, error); });
    if (localContext) this.localRelease = active.request;
  }

  async interruptStreaming(): Promise<boolean> {
    const active = this.active;
    if (!active || active.phase !== "streaming") return false;
    this.active = null;
    if (active.remote) {
      try { await invoke("cancel_request", { requestId: active.id }); }
      catch (error) { console.error("取消 Agent 请求失败", error); }
    }
    // Local inference holds a native lock until the interrupted command returns.
    await active.request;
    return true;
  }

  cancel(): void {
    const active = this.active;
    this.active = null;
    if (active?.remote) {
      void invoke("cancel_request", { requestId: active.id }).catch((error) => console.error("取消 Agent 请求失败", error));
    }
  }

  dispose(): void {
    this.cancel();
    this.disposed = true;
    for (const unlisten of this.unlisten) unlisten();
    this.unlisten = [];
  }
}
