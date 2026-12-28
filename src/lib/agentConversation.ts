import { loadAgentSessions, loadAgentSession, loadImportMetadata, saveAgentSession, deleteAgentSessions, saveImportedDeepSeekSessions } from "./db";
import { DEEPSEEK_IMPORT_BATCH } from "./deepseekChatArchive";
import type { ChatAttachment } from "./agentAttachments";
import type { LocalPlaybackChoice } from "./agentDesktop";
import type { AgentMode, WorkArtifact, WorkStep } from "./agentWork";
import type { WebReference } from "./agentResearch";
import type { SessionReference } from "./agentSessionReferences";
import type { PermissionCategory } from "./agentPermissions";
export type ModelMessage = Record<string, unknown>;
export interface MessageQuote {
  permScope?: PermissionCategory[];
  memoryGrant?: string;
  id: string; sessionId: string; title: string; mode: AgentMode; role: ChatMessage["role"]; text: string;
  excerpt?: { messageIndex: number } & ({ start: number; length: number } | { renderedText: string });
}
export type MessageQuoteSource = Omit<MessageQuote, "text">;
export interface ChatMessage {
  role: "user" | "assistant"; content: string; id?: string; sentAt?: number; durationMs?: number;
  attachments?: ChatAttachment[]; img?: string; sources?: WebReference[]; references?: SessionReference[];
  quotes?: MessageQuoteSource[]; webSearch?: boolean; musicChoices?: LocalPlaybackChoice[]; musicRequest?: string;
  permScope?: PermissionCategory[];
  memoryGrant?: string;
}
export type FollowUpMode = "steer" | "queue";
export interface AgentFollowUp { id: string; text: string; mode: FollowUpMode }
export interface Workspace { id: string; path: string }
export interface AgentSession {
  id: string; mode: AgentMode; title: string; updated: number;
  surface?: "side";
  origin?: "deepseek-web";
  chat: ChatMessage[]; history: ModelMessage[]; plan: WorkStep[]; artifacts: WorkArtifact[];
  workspace?: Workspace;
  pinned?: boolean;
  titleLocked?: boolean;
  lastUsage?: { input: number; output: number; model: string };
  followUps?: AgentFollowUp[];
  editedFrom?: string;
  replacedTurns?: { at: number; messages: ChatMessage[] }[];
  continuation?: { sourceId: string; summary: string; messages?: MessageQuote[] };
}
export type AgentSessionSummary = Pick<AgentSession, "id" | "mode" | "title" | "updated" | "pinned" | "surface" | "origin">;
export function newSession(mode: AgentMode, surface?: AgentSession["surface"]): AgentSession {
  return { id: crypto.randomUUID(), mode, surface, title: "新会话", updated: Date.now(), chat: [], history: [], plan: [], artifacts: [] };
}
export function isBlankSession(session: AgentSession): boolean {
  return !session.chat.length && !session.history.length && !session.plan.length && !session.artifacts.length
    && !session.followUps?.length && !session.workspace && !session.continuation && !session.pinned && !session.titleLocked && session.title === "新会话";
}
/** Resolve interrupted tool batches without erasing earlier turns or repeating writes. */
export function settleInterrupted(history: ModelMessage[], missingResult = "此调用已中断，结果未知。不要自动重复写入；先查询状态或向用户说明。"): ModelMessage[] {
  const result: ModelMessage[] = [];
  let missing: string[] = [];
  const flush = () => { for (const id of missing) result.push({ role: "tool", tool_call_id: id, content: missingResult }); missing = []; };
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
export function importDeepSeekSessions(sessions: AgentSession[]) {
  const task = queue.catch(() => {}).then(async () => {
    if (sessions.some(session => session.origin !== "deepseek-web" || !session.id.startsWith("deepseek-web:"))) throw Error("导入会话来源无效");
    if (sessions.length > DEEPSEEK_IMPORT_BATCH) throw Error("导入批次过大");
    const latest = new Map<string, AgentSession>();
    for (const session of sessions) {
      const current = latest.get(session.id);
      if (!current || session.updated > current.updated) latest.set(session.id, session);
    }
    const existing = new Map((await loadImportMetadata([...latest.keys()])).map(session => [session.id, session]));
    const changed: AgentSession[] = [];
    for (const session of latest.values()) {
      const old = existing.get(session.id);
      if (!old) changed.push(session);
      else if (old.origin === "deepseek-web" && session.updated > old.updated) {
        changed.push({ ...session, ...(old.titleLocked ? { title: old.title, titleLocked: true } : {}), pinned: !!old.pinned });
      }
    }
    if (changed.length) await saveImportedDeepSeekSessions(changed);
    for (const session of changed) deleted.delete(session.id);
    return changed;
  });
  queue = task;
  return task.then(changed => {
    if (changed.length) notifySessions(changed.map(session => session.id));
    return changed.length;
  });
}
export function persistSession(session: AgentSession, retainOnFailure = true): Promise<void> {
  const copy = structuredClone(session);
  if (JSON.stringify(copy).length > 28 * 1024 * 1024) return Promise.reject(Error("会话超过 28 MB，请新建会话；当前内容仍在本页"));
  if (retainOnFailure) unsaved.set(copy.id, copy);
  const pending = unsaved.get(copy.id);
  const task = queue.catch(() => {}).then(async () => {
    if (deleted.has(copy.id)) { unsaved.delete(copy.id); throw Error("会话已删除，请新建会话"); }
    Object.assign(copy, metadata.get(copy.id));
    await saveAgentSession(copy);
    if (unsaved.get(copy.id) === pending) unsaved.delete(copy.id);
  });
  queue = task;
  return task;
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
export function removeSessions(ids: string[], memoryMode?: "keep" | "delete", keepSharedIds?: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  const task = queue.catch(() => {}).then(async () => {
    await (keepSharedIds !== undefined
      ? deleteAgentSessions(unique, memoryMode ?? "keep", keepSharedIds)
      : memoryMode ? deleteAgentSessions(unique, memoryMode) : deleteAgentSessions(unique));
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
