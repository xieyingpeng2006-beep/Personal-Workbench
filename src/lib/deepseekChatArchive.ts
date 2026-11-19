import type { AgentSession } from "./agentConversation";

export const DEEPSEEK_ARCHIVE_LIMIT = 128 * 1024 * 1024;
export const DEEPSEEK_IMPORT_BATCH = 40;
export const importedDeepSeekId = (id: string) => `deepseek-web:${id}`;

export interface DeepSeekImportItem { id: string; title: string; updated: number; messages?: number }
export type DeepSeekImportRequest = { file: File; ids?: string[]; automatic?: boolean } | { next: true };
export type DeepSeekImportReply =
  | { items: DeepSeekImportItem[]; skipped: number }
  | { sessions: AgentSession[]; skipped: number; more?: boolean }
  | { error: string };
