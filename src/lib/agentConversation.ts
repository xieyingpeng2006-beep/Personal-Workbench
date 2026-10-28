import { loadAgentSessions, loadAgentSession, saveAgentSession } from "./db";
import type { ChatAttachment } from "./agentAttachments";
import type { AgentMode, WorkArtifact, WorkStep } from "./agentWork";
export type ModelMessage = Record<string, unknown>;
export interface ChatMessage { role: "user" | "assistant"; content: string; attachments?: ChatAttachment[]; img?: string }
export interface Workspace { id: string; path: string }
export interface AgentSession {
  id: string; mode: AgentMode; title: string; updated: number;
  chat: ChatMessage[]; history: ModelMessage[]; plan: WorkStep[]; artifacts: WorkArtifact[];
  workspace?: Workspace;
  lastUsage?: { input: number; output: number; model: string };
}
export type AgentSessionSummary = Pick<AgentSession, "id" | "mode" | "title" | "updated">;
export function newSession(mode: AgentMode): AgentSession {
  return { id: crypto.randomUUID(), mode, title: "新会话", updated: Date.now(), chat: [], history: [], plan: [], artifacts: [] };
}
/** Resolve interrupted tool batches without erasing earlier turns or repeating writes. */
export function settleInterrupted(history: ModelMessage[]): ModelMessage[] {
  const result: ModelMessage[] = [];
  let missing: string[] = [];
  const flush = () => { for (const id of missing) result.push({ role: "tool", tool_call_id: id, content: "此调用已中断，结果未知。不要自动重复写入；先查询状态或向用户说明。" }); missing = []; };
  for (const message of history) {
    if (message.role !== "tool") flush();
    result.push(message);
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) missing = message.tool_calls.map(c => c.id);
    if (message.role === "tool") missing = missing.filter(id => id !== message.tool_call_id);
  }
  flush(); return result;
}
let queue: Promise<unknown> = Promise.resolve();
const unsaved = new Map<string, AgentSession>();
export async function listSessions(): Promise<AgentSessionSummary[]> {
  await queue.catch(() => {});
  const persisted = await loadAgentSessions();
  const merged = new Map(persisted.map(s => [s.id, s]));
  for (const [id, value] of unsaved) merged.set(id, value);
  return [...merged.values()].sort((a,b) => b.updated - a.updated);
}
export async function readSession(id: string): Promise<AgentSession> {
  await queue.catch(() => {});
  return unsaved.get(id) ?? await loadAgentSession(id);
}
export function persistSession(session: AgentSession): Promise<void> {
  const copy = structuredClone(session);
  if (JSON.stringify(copy).length > 28 * 1024 * 1024) return Promise.reject(Error("会话超过 28 MB，请新建会话；当前内容仍在本页"));
  unsaved.set(copy.id, copy);
  const task = queue.catch(() => {}).then(() => saveAgentSession(copy));
  queue = task;
  return task.then(() => { if (unsaved.get(copy.id) === copy) unsaved.delete(copy.id); });
}
export function estimateTokens(value: unknown): number {
  // Deliberately approximate: images use a placeholder, never count base64 as text tokens.
  const text = JSON.stringify(value, (key, value) => key === "url" && typeof value === "string" && value.startsWith("data:image/") ? "[image]" : value) || "";
  const nonAscii = (text.match(/[^\x00-\x7f]/g) || []).length;
  const images = (text.match(/\[image\]/g) || []).length;
  return Math.ceil((text.length - nonAscii) / 3.5 + nonAscii * 0.8 + images * 1600);
}
