import { unzipSync } from "fflate";
import type { AgentSession, ChatMessage } from "./agentConversation";
import { DEEPSEEK_ARCHIVE_LIMIT, DEEPSEEK_IMPORT_BATCH, importedDeepSeekId, type DeepSeekImportItem } from "./deepseekChatArchive";

const MIB = 1024 * 1024;
const INDEX = "chat_session_index.json";
const MANIFEST = "manifest.json";
const sessionPath = (id: string) => `chat_sessions/${id}.json`;
const validId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,120}$/.test(id);
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const title = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 100) : "") || "DeepSeek 对话";


function readJson(entries: Record<string, Uint8Array>, name: string): unknown {
  const bytes = entries[name];
  if (!bytes) throw Error("导出包缺少所需文件");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw Error("导出包中的会话数据无法读取"); }
}

function extract(bytes: Uint8Array, limits: Map<string, number>) {
  const names = new Set<string>();
  const entries = unzipSync(bytes, { filter: entry => {
    if (!limits.has(entry.name)) return false;
    if (names.has(entry.name)) throw Error("导出包包含重复的会话条目");
    names.add(entry.name);
    return entry.originalSize <= limits.get(entry.name)!;
  } });
  return entries;
}

export function previewDeepSeekArchive(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > DEEPSEEK_ARCHIVE_LIMIT) throw Error("请选择不超过 128 MiB 的 DeepSeek 导出 ZIP");
  const entries = extract(bytes, new Map([[MANIFEST, 16_384], [INDEX, 8 * MIB]]));
  if (object(readJson(entries, MANIFEST))?.export_format_version !== 3) throw Error("目前支持 DeepSeek 第 3 版导出包");
  const rows = readJson(entries, INDEX);
  if (!Array.isArray(rows)) throw Error("导出包的会话索引无效");
  const items = new Map<string, DeepSeekImportItem>();
  for (const value of rows) {
    const row = object(value);
    if (!row || !validId(row.id)) continue;
    const updated = typeof row.updated_at === "string" ? Date.parse(row.updated_at) : NaN;
    if (!Number.isFinite(updated) || updated < 0 || (items.get(row.id)?.updated ?? -1) >= updated) continue;
    items.set(row.id, { id: row.id, title: title(row.title), updated,
      messages: typeof row.message_count === "number" && Number.isSafeInteger(row.message_count) && row.message_count >= 0 ? row.message_count : undefined });
  }
  const sorted = [...items.values()].sort((a, b) => b.updated - a.updated);
  return { items: sorted, skipped: rows.length - sorted.length };
}

function parseConversation(value: unknown, item: DeepSeekImportItem): AgentSession {
  const data = object(value);
  if (!data || data.id !== item.id || !Array.isArray(data.messages)) throw Error("会话内容与索引不匹配");
  const messages = new Map<number, Record<string, unknown>>();
  let latest: number | undefined;
  for (const entry of data.messages) {
    const message = object(entry);
    if (!message || typeof message.id !== "number" || !Number.isSafeInteger(message.id) || message.id < 0 || messages.has(message.id)) {
      throw Error("会话消息树无效");
    }
    messages.set(message.id, message);
    if (latest === undefined || message.id > latest) latest = message.id;
  }

  let next = typeof data.current_message_id === "number" ? data.current_message_id : latest;
  const visited = new Set<number>();
  const chat: ChatMessage[] = [];
  // Bound the retained text, prioritizing the visible branch's recent turns.
  let remaining = 64 * 1024;
  while (next !== undefined) {
    const message = messages.get(next);
    if (!message || visited.has(next)) throw Error("会话分支无效");
    visited.add(next);
    const role = message.role === "USER" ? "user" : message.role === "ASSISTANT" && message.status === "FINISHED" ? "assistant" : undefined;
    if (role && remaining > 0 && Array.isArray(message.fragments)) {
      const allowed = role === "user" ? "REQUEST" : "RESPONSE";
      const pieces: string[] = [];
      for (const part of message.fragments) {
        const fragment = object(part);
        if (fragment?.type !== allowed || typeof fragment.content !== "string") continue;
        const text = fragment.content.trim();
        if (!text) continue;
        const limit = Math.min(remaining, 12 * 1024);
        const piece = text.length > limit ? text.slice(0, limit - 1) + "…" : text;
        pieces.push(piece);
        remaining -= piece.length + 1;
        if (remaining <= 0) break;
      }
      if (pieces.length) chat.push({ role, content: pieces.join("\n") });
    }
    const parent = message.parent_id;
    if (parent === null) break;
    if (typeof parent !== "number") throw Error("会话分支无效");
    next = parent;
  }
  if (!chat.length) throw Error("没有可引用的正文");
  return { id: importedDeepSeekId(item.id), title: title(data.title ?? item.title), updated: item.updated,
    origin: "deepseek-web", mode: "chat", chat: chat.reverse(), history: [], artifacts: [], plan: [] };
}

export function parseDeepSeekSelection(bytes: Uint8Array, ids: readonly string[]) {
  const wanted = new Set(ids);
  if (!wanted.size || wanted.size > DEEPSEEK_IMPORT_BATCH || !ids.every(validId)) throw Error("请选择 1–40 个会话");
  const { items } = previewDeepSeekArchive(bytes);
  const selection = items.filter(item => wanted.has(item.id));
  const result = parseDeepSeekBatch(bytes, selection);
  return { sessions: result.sessions, skipped: result.skipped + wanted.size - selection.length };
}

export function parseDeepSeekBatch(bytes: Uint8Array, selection: readonly DeepSeekImportItem[]) {
  const entries = extract(bytes, new Map(selection.map(item => [sessionPath(item.id), 2 * MIB])));
  const sessions: AgentSession[] = [];
  for (const item of selection) {
    try { sessions.push(parseConversation(readJson(entries, sessionPath(item.id)), item)); }
    catch { /* Report missing, oversized, and malformed entries without dropping other selected sessions. */ }
  }
  return { sessions, skipped: selection.length - sessions.length };
}
