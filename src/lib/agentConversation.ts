import { loadAgentSessions, loadAgentSession, saveAgentSession, deleteAgentSessions } from "./db";
import type { ChatAttachment } from "./agentAttachments";
import type { AgentMode, WorkArtifact, WorkStep } from "./agentWork";
import type { WebReference } from "./agentResearch";
export type ModelMessage = Record<string, unknown>;
export interface ChatMessage { role: "user" | "assistant"; content: string; attachments?: ChatAttachment[]; img?: string; sources?: WebReference[] }
export interface Workspace { id: string; path: string }
export interface AgentSession {
  id: string; mode: AgentMode; title: string; updated: number;
  chat: ChatMessage[]; history: ModelMessage[]; plan: WorkStep[]; artifacts: WorkArtifact[];
  workspace?: Workspace;
  pinned?: boolean;
  titleLocked?: boolean;
  lastUsage?: { input: number; output: number; model: string };
}
export type AgentSessionSummary = Pick<AgentSession, "id" | "mode" | "title" | "updated" | "pinned">;
export function newSession(mode: AgentMode): AgentSession {
  return { id: crypto.randomUUID(), mode, title: "新会话", updated: Date.now(), chat: [], history: [], plan: [], artifacts: [] };
}
export function isBlankSession(session: AgentSession): boolean {
  return !session.chat.length && !session.history.length && !session.plan.length && !session.artifacts.length
    && !session.workspace && !session.pinned && !session.titleLocked && session.title === "新会话";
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
// Serialize metadata edits/deletion with autosaves; stale panels cannot resurrect deletions.
const deleted = new Set<string>();
const metadata = new Map<string, Partial<Pick<AgentSession, "title" | "titleLocked" | "pinned">>>();
const listeners = new Set<(ids: string[], removed: boolean) => void>();
export function subscribeSessionChanges(listener: (ids: string[], removed: boolean) => void) {
  listeners.add(listener); return () => { listeners.delete(listener); };
}
function notifySessions(ids: string[], removed = false) { for (const listener of listeners) listener(ids, removed); }
export async function listSessions(): Promise<AgentSessionSummary[]> {
  await queue.catch(() => {});
  const persisted = await loadAgentSessions();
  const merged = new Map(persisted.map(s => [s.id, s]));
  for (const [id, value] of unsaved) merged.set(id, value);
  return [...merged.values()].filter(s => !deleted.has(s.id)).map(s => ({...s,...metadata.get(s.id)})).sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated);
}
export async function readSession(id: string): Promise<AgentSession> {
  await queue.catch(() => {});
  if (deleted.has(id)) throw Error("会话已删除");
  return unsaved.get(id) ?? await loadAgentSession(id);
}
export function persistSession(session: AgentSession): Promise<void> {
  const copy = structuredClone(session);
  if (JSON.stringify(copy).length > 28 * 1024 * 1024) return Promise.reject(Error("会话超过 28 MB，请新建会话；当前内容仍在本页"));
  unsaved.set(copy.id, copy);
  const task = queue.catch(() => {}).then(async () => {
    if (deleted.has(copy.id)) { unsaved.delete(copy.id); throw Error("会话已删除，请新建会话"); }
    Object.assign(copy, metadata.get(copy.id));
    await saveAgentSession(copy);
  });
  queue = task;
  return task.then(() => { if (unsaved.get(copy.id) === copy) unsaved.delete(copy.id); });
}
export function editSession(id: string, patch: { title?: string; pinned?: boolean }): Promise<AgentSession> {
  const task = queue.catch(() => {}).then(async () => {
    if (deleted.has(id)) throw Error("会话已删除");
    const value = structuredClone(unsaved.get(id) ?? await loadAgentSession(id));
    Object.assign(value, metadata.get(id));
    if (patch.title !== undefined) {
      const title = patch.title.trim();
      if (!title || title.length > 100) throw Error("名称须为 1–100 个字符");
      value.title = title; value.titleLocked = true;
    }
    if (patch.pinned !== undefined) value.pinned = patch.pinned;
    await saveAgentSession(value);
    metadata.set(id, { ...(value.titleLocked ? { title:value.title, titleLocked:true } : {}), pinned:value.pinned });
    if (unsaved.has(id)) Object.assign(unsaved.get(id)!, metadata.get(id));
    return value;
  });
  queue = task;
  return task.then(value => { notifySessions([id]); return value; });
}
export function removeSessions(ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  const task = queue.catch(() => {}).then(async () => {
    await deleteAgentSessions(unique);
    for (const id of unique) { deleted.add(id); unsaved.delete(id); metadata.delete(id); }
  });
  queue = task;
  return task.then(() => { notifySessions(unique, true); });
}
export function saveSessionWorkspace(id: string, workspace?: Workspace, initial?: AgentSession): Promise<void> {
  const task = queue.catch(() => {}).then(async () => {
    if (deleted.has(id)) throw Error("会话已删除");
    const value = structuredClone(unsaved.get(id) ?? initial ?? await loadAgentSession(id));
    Object.assign(value, metadata.get(id));
    value.workspace = workspace; value.updated = Date.now();
    await saveAgentSession(value);
    if (unsaved.has(id)) unsaved.get(id)!.workspace = workspace;
  });
  queue = task; return task;
}
export function estimateTokens(value: unknown): number {
  // Deliberately approximate: images use a placeholder, never count base64 as text tokens.
  const text = JSON.stringify(value, (key, value) => key === "url" && typeof value === "string" && value.startsWith("data:image/") ? "[image]" : value) || "";
  const nonAscii = (text.match(/[^\x00-\x7f]/g) || []).length;
  const images = (text.match(/\[image\]/g) || []).length;
  return Math.ceil((text.length - nonAscii) / 3.5 + nonAscii * 0.8 + images * 1600);
}
