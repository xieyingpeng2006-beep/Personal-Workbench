import { invoke } from "@tauri-apps/api/core";

export class RequestCancelled extends Error {
  constructor() { super("请求已取消"); }
}

/** One logical operation may contain several cancellable IPC requests. */
export class RequestScope {
  private current: string | null = null;
  private pending = new Set<string>();
  private controller = new AbortController();
  get signal(): AbortSignal { return this.controller.signal; }

  start(): string {
    this.cancel();
    this.controller = new AbortController();
    this.current = crypto.randomUUID();
    return this.current;
  }
  isCurrent(id: string): boolean { return this.current === id; }
  cancel(): void {
    this.current = null;
    this.controller.abort();
    for (const requestId of this.pending) {
      void invoke("cancel_request", { requestId }).catch((error) => console.error("取消请求失败", error));
    }
    this.pending.clear();
  }
  async invoke<T>(id: string, command: string, args: Record<string, unknown>): Promise<T> {
    if (!this.isCurrent(id)) throw new RequestCancelled();
    const requestId = crypto.randomUUID();
    this.pending.add(requestId);
    try {
      const value = await invoke<T>(command, { ...args, requestId });
      if (!this.isCurrent(id)) throw new RequestCancelled();
      return value;
    } finally { this.pending.delete(requestId); }
  }
}
