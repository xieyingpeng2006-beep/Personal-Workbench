import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { bytesBase64 } from "./agentFileEncoding";
import { todayStr } from "./types";

export type JournalKind = "text" | "reply" | "audio";
export type TranscriptStatus = "none" | "done" | "unavailable" | "failed";

export interface JournalEntry {
  id: string;
  day: string;
  title: string;
  content: string;
  kind: JournalKind;
  sourceSessionId: string | null;
  audioId: string | null;
  audioName: string | null;
  audioDurationMs: number | null;
  transcriptStatus: TranscriptStatus;
  transcriptNote: string;
  createdAt: number;
  updatedAt: number;
}

export interface OfflineTranscribeStatus {
  available: boolean;
  engine: "whisper" | "windows_sapi" | "none";
  recognizers: string[];
  whisperReady: boolean;
  cliPath: string;
  modelPath: string;
  detail: string;
}

export interface OfflineTranscribeResult {
  ok: boolean;
  engine?: string;
  text?: string;
  status?: "unavailable" | "failed";
  reason?: string;
}

export const JOURNAL_CHANGED_EVENT = "wb-journal-changed";
export const MAX_JOURNAL_AUDIO_MS = 30 * 60 * 1000;
export const JOURNAL_WAV_SAMPLE_RATE = 16000;
export const MAX_JOURNAL_WAV_BYTES = 64 * 1024 * 1024;
export const JOURNAL_AUDIO_CHUNK_BYTES = 1024 * 1024;
const LEGACY_FILE_STORE_LIMIT = 32 * 1024 * 1024;

export function estimateJournalWavBytes(durationMs: number): number {
  const safeMs = Math.max(0, Math.round(durationMs));
  return 44 + Math.ceil((safeMs / 1000) * JOURNAL_WAV_SAMPLE_RATE) * 2;
}

/**
 * 日记录音专用 WAV 编码器：上限为流式落盘通道的 64 MiB（覆盖 30 分钟）。
 * 通用转码用的 encodeWav 只允许 32 MiB（约 17 分 28 秒），不能用于日记长录音。
 */
export function encodeJournalWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const frames = channels[0]?.length || 0;
  if (
    !frames
    || channels.length !== 1
    || channels.some((channel) => channel.length !== frames)
    || !Number.isInteger(sampleRate)
    || sampleRate < 8000
    || sampleRate > 192000
  ) {
    throw Error("音频采样参数无效");
  }
  const dataSize = frames * 2;
  if (dataSize + 44 > MAX_JOURNAL_WAV_BYTES) {
    throw Error("单条录音超过 64 MB 上限，请分段录制");
  }
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);
  const label = (at: number, text: string) => bytes.set(new TextEncoder().encode(text), at);
  label(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  label(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, "data");
  view.setUint32(40, dataSize, true);
  const channel = channels[0];
  for (let i = 0, at = 44; i < frames; i++, at += 2) {
    const raw = channel[i];
    const sample = raw === raw ? Math.max(-1, Math.min(1, raw)) : 0;
    view.setInt16(at, sample < 0 ? sample * 32768 : sample * 32767, true);
  }
  return bytes;
}

function notifyJournalChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(JOURNAL_CHANGED_EVENT));
  }
}

type DbRow = Record<string, unknown>;

function rowToJournal(r: DbRow): JournalEntry {
  const kind = r.kind === "reply" || r.kind === "audio" ? r.kind : "text";
  const status =
    r.transcript_status === "done" || r.transcript_status === "unavailable" || r.transcript_status === "failed"
      ? r.transcript_status
      : "none";
  return {
    id: String(r.id),
    day: String(r.day ?? todayStr()),
    title: String(r.title ?? ""),
    content: String(r.content ?? ""),
    kind,
    sourceSessionId: r.source_session_id == null ? null : String(r.source_session_id),
    audioId: r.audio_id == null ? null : String(r.audio_id),
    audioName: r.audio_name == null ? null : String(r.audio_name),
    audioDurationMs: r.audio_duration_ms == null ? null : Number(r.audio_duration_ms),
    transcriptStatus: status,
    transcriptNote: String(r.transcript_note ?? ""),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

export async function listJournalEntries(filter?: {
  query?: string;
  kind?: "" | JournalKind;
  day?: string;
}): Promise<JournalEntry[]> {
  try {
    const rows = await Database.get("sqlite:workbench.db").select<DbRow[]>(
      "SELECT * FROM journal_entry ORDER BY day DESC, created_at DESC, id DESC",
    );
    const all = rows.map(rowToJournal);
    const terms = (filter?.query ?? "").normalize("NFKC").trim().toLowerCase().split(/\s+/u).filter(Boolean);
    return all.filter((entry) => {
      if (filter?.kind && entry.kind !== filter.kind) return false;
      if (filter?.day && entry.day !== filter.day) return false;
      if (terms.length) {
        const hay = `${entry.title} ${entry.content} ${entry.audioName ?? ""} ${entry.day}`.normalize("NFKC").toLowerCase();
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  } catch {
    return [];
  }
}

export async function createJournalEntry(input: {
  day?: string;
  title: string;
  content: string;
  kind?: JournalKind;
  sourceSessionId?: string | null;
  audioId?: string | null;
  audioName?: string | null;
  audioDurationMs?: number | null;
  transcriptStatus?: TranscriptStatus;
  transcriptNote?: string;
}): Promise<JournalEntry> {
  const title = input.title.trim().slice(0, 120) || "未命名日记";
  const content = input.content.trim().slice(0, 50_000);
  if (!content && !input.audioId) throw Error("日记正文和录音不能同时为空");
  const now = Date.now();
  const entry: JournalEntry = {
    id: crypto.randomUUID(),
    day: input.day || todayStr(),
    title,
    content,
    kind: input.kind ?? (input.audioId ? "audio" : "text"),
    sourceSessionId: input.sourceSessionId ?? null,
    audioId: input.audioId ?? null,
    audioName: input.audioName ?? null,
    audioDurationMs: input.audioDurationMs ?? null,
    transcriptStatus: input.transcriptStatus ?? "none",
    transcriptNote: input.transcriptNote ?? "",
    createdAt: now,
    updatedAt: now,
  };
  await Database.get("sqlite:workbench.db").execute(
    `INSERT INTO journal_entry (id, day, title, content, kind, source_session_id, audio_id, audio_name, audio_duration_ms, transcript_status, transcript_note, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      entry.id,
      entry.day,
      entry.title,
      entry.content,
      entry.kind,
      entry.sourceSessionId,
      entry.audioId,
      entry.audioName,
      entry.audioDurationMs,
      entry.transcriptStatus,
      entry.transcriptNote,
      entry.createdAt,
      entry.updatedAt,
    ],
  );
  notifyJournalChanged();
  return entry;
}

export async function updateJournalEntry(
  id: string,
  patch: Partial<Pick<JournalEntry, "day" | "title" | "content" | "transcriptStatus" | "transcriptNote">>,
): Promise<void> {
  const db = Database.get("sqlite:workbench.db");
  const rows = await db.select<DbRow[]>("SELECT * FROM journal_entry WHERE id=$1", [id]);
  if (!rows.length) throw Error("找不到该日记记录");
  const existing = rowToJournal(rows[0]);
  const title = (patch.title !== undefined ? patch.title : existing.title).trim().slice(0, 120) || "未命名日记";
  const content = (patch.content !== undefined ? patch.content : existing.content).slice(0, 50_000);
  const day = patch.day || existing.day;
  const transcriptStatus = patch.transcriptStatus ?? existing.transcriptStatus;
  const transcriptNote = patch.transcriptNote ?? existing.transcriptNote;
  await db.execute(
    "UPDATE journal_entry SET day=$2, title=$3, content=$4, transcript_status=$5, transcript_note=$6, updated_at=$7 WHERE id=$1",
    [id, day, title, content, transcriptStatus, transcriptNote, Date.now()],
  );
  notifyJournalChanged();
}

export async function saveReplyAsJournal(
  replyText: string,
  sessionTitle?: string,
  sessionId?: string,
): Promise<JournalEntry> {
  const clean = replyText.trim();
  if (!clean) throw Error("回复正文为空，无法转为日记");
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim())?.replace(/^#+\s*/, "").trim() || "";
  const title = (sessionTitle && sessionTitle !== "新会话" ? `助手回复 · ${sessionTitle}` : `助手回复 · ${firstLine}`).slice(0, 80);
  return createJournalEntry({
    day: todayStr(),
    title,
    content: clean,
    kind: "reply",
    sourceSessionId: sessionId ?? null,
  });
}

const retainedAudioRefIds = new Set<string>();
export function registerRetainedDraftAudioId(id: string | undefined, add: boolean) {
  if (!id) return;
  if (add) retainedAudioRefIds.add(id);
  else retainedAudioRefIds.delete(id);
}

/** 安全删除日记：仅当底层音频不再被任何其他日记、会话或内存待存草稿引用时才删除物理文件；删失败写入待清理队列。 */
export async function deleteJournalEntry(
  id: string,
  options?: { removeUnreferencedAudio?: boolean },
): Promise<{ deletedAudioFile: boolean; keptSharedAudio: boolean; failedAudioDelete?: boolean }> {
  const db = Database.get("sqlite:workbench.db");
  const rows = await db.select<DbRow[]>("SELECT audio_id FROM journal_entry WHERE id=$1", [id]);
  if (!rows.length) return { deletedAudioFile: false, keptSharedAudio: false };
  const audioId = rows[0].audio_id == null ? null : String(rows[0].audio_id);
  await db.execute("DELETE FROM journal_entry WHERE id=$1", [id]);
  let result: { deletedAudioFile: boolean; keptSharedAudio: boolean; failedAudioDelete?: boolean } = {
    deletedAudioFile: false,
    keptSharedAudio: false,
  };
  if (audioId && options?.removeUnreferencedAudio !== false) {
    try {
      result = await removeUnusedJournalAudio(audioId);
    } catch {
      try {
        await db.execute("INSERT OR IGNORE INTO meta(key,value) VALUES($1,'1')", [`pending_journal_delete:${audioId}`]);
      } catch { /* ignore enqueue failure */ }
      result = { deletedAudioFile: false, keptSharedAudio: false, failedAudioDelete: true };
    }
  }
  notifyJournalChanged();
  return result;
}

export async function removeUnusedJournalAudio(audioId: string) {
  if (retainedAudioRefIds.has(audioId)) return { deletedAudioFile: false, keptSharedAudio: true };
  const db = Database.get("sqlite:workbench.db");
  const [journals] = await db.select<{cnt:number}[]>("SELECT COUNT(*) AS cnt FROM journal_entry WHERE audio_id=$1", [audioId]);
  const [sessions] = await db.select<{cnt:number}[]>("SELECT COUNT(*) AS cnt FROM agent_session WHERE payload LIKE $1", [`%${audioId}%`]);
  if (Number(journals?.cnt) !== 0 || Number(sessions?.cnt) !== 0) return { deletedAudioFile:false, keptSharedAudio:true };
  const deletedAudioFile = await invoke<boolean>("agent_file_delete", { id: audioId });
  return { deletedAudioFile, keptSharedAudio:false };

}

/** 分块流式将已编码的 16kHz 单声道 16-bit PCM WAV 写入受控 work-files 库（最高 64 MiB，覆盖 30 分钟录音）。 */
export async function storeJournalWavBytes(
  wav: Uint8Array,
  durationMs: number,
): Promise<{ id: string; bytes: number; name: string; durationMs: number }> {
  if (!wav.byteLength) throw Error("录音内容为空，未保存");
  if (durationMs > MAX_JOURNAL_AUDIO_MS) {
    throw Error("单条录音最长 30 分钟，请分段录制");
  }
  if (wav.byteLength > MAX_JOURNAL_WAV_BYTES) {
    throw Error("单条录音超过 64 MB 上限，请分段录制");
  }
  let asset: { id: string; bytes: number } | null = null;
  const uploadId = await invoke<string | null>("agent_journal_audio_begin");
  if (typeof uploadId === "string" && uploadId) {
    try {
      for (let offset = 0; offset < wav.byteLength; offset += JOURNAL_AUDIO_CHUNK_BYTES) {
        const slice = wav.subarray(offset, Math.min(wav.byteLength, offset + JOURNAL_AUDIO_CHUNK_BYTES));
        await invoke("agent_journal_audio_append", {
          uploadId,
          chunk: bytesBase64(slice),
        });
      }
      asset = await invoke<{ id: string; bytes: number }>("agent_journal_audio_finish", { uploadId });
    } catch (err) {
      await invoke("agent_journal_audio_abort", { uploadId }).catch(() => {});
      throw err;
    }
  } else if (wav.byteLength <= LEGACY_FILE_STORE_LIMIT) {
    asset = await invoke<{ id: string; bytes: number }>("agent_file_store", {
      data: bytesBase64(wav),
    });
  } else {
    throw Error("流式录音存储通道不可用，无法保存超过 32 MB 的长录音");
  }
  if (!asset || typeof asset.id !== "string") {
    throw Error("录音文件落盘未返回有效引用");
  }
  const stamp = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const name = `录音笔记-${todayStr()}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}.wav`;
  return { id: asset.id, bytes: asset.bytes, name, durationMs };
}

/** 将录音原始字节转为 16kHz 单声道 16-bit PCM WAV 并流式存入受控 work-files 库。 */
export async function storeJournalWavFromBuffer(
  rawAudioBuffer: ArrayBuffer,
  durationMs: number,
  options?: { clampToLimit?: boolean },
): Promise<{ id: string; bytes: number; name: string; durationMs: number; trimmed?: boolean }> {
  let trimmed = false;
  if (durationMs > MAX_JOURNAL_AUDIO_MS + 2000) {
    if (!options?.clampToLimit) {
      throw Error("单条录音最长 30 分钟，请分段录制");
    }
    trimmed = true;
  }
  const decoder = new AudioContext();
  let wav: Uint8Array;
  let realDurationMs = durationMs;
  try {
    const clip = await decoder.decodeAudioData(rawAudioBuffer.slice(0));
    if (!clip.length) throw Error("录音内容为空，未保存");
    realDurationMs = Math.round(clip.duration * 1000);
    if (realDurationMs > MAX_JOURNAL_AUDIO_MS + 2000) {
      if (!options?.clampToLimit) {
        throw Error("单条录音最长 30 分钟，请分段录制");
      }
      trimmed = true;
    }
    const rate = JOURNAL_WAV_SAMPLE_RATE;
    realDurationMs = Math.min(realDurationMs, MAX_JOURNAL_AUDIO_MS);
    const frames = Math.min(Math.ceil(clip.duration * rate), MAX_JOURNAL_AUDIO_MS * rate / 1000);
    const offline = new OfflineAudioContext(1, Math.max(1, frames), rate);
    const src = offline.createBufferSource();
    src.buffer = clip;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    wav = encodeJournalWav([rendered.getChannelData(0)], rate);
  } finally {
    await decoder.close().catch(() => {});
  }
  const stored = await storeJournalWavBytes(wav, realDurationMs);
  return trimmed ? { ...stored, trimmed: true } : stored;
}

export async function readJournalAudioBlob(audioId: string): Promise<Blob> {
  const base64 = await invoke<string>("agent_file_read", { id: audioId });
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: "audio/wav" });
}

export async function exportJournalAudioFile(entry: JournalEntry): Promise<string | null> {
  if (!entry.audioId) throw Error("该日记没有关联录音文件");
  const filename = entry.audioName || `录音笔记-${entry.day}.wav`;
  const finalName = filename.endsWith(".wav") ? filename : filename + ".wav";
  const streamed = await invoke<{ saved?: boolean; path?: string } | null>("agent_journal_audio_export", {
    id: entry.audioId,
    name: finalName,
  });
  if (streamed && typeof streamed === "object" && "saved" in streamed) {
    return streamed.saved ? (streamed.path ?? null) : null;
  }
  const data = await invoke<string>("agent_file_read", { id: entry.audioId });
  return invoke<string | null>("agent_artifact_save", {
    workspaceId: null,
    name: finalName,
    data,
  });
}

export async function fetchOfflineTranscribeStatus(): Promise<OfflineTranscribeStatus> {
  try {
    return await invoke<OfflineTranscribeStatus>("offline_transcribe_status");
  } catch {
    return {
      available: false,
      engine: "none",
      recognizers: [],
      whisperReady: false,
      cliPath: "",
      modelPath: "",
      detail: "未检测到可用的本机离线转写模型，不会自动上传或切换付费服务。",
    };
  }
}

export async function runOfflineJournalTranscription(
  entry: JournalEntry,
  language = "zh-CN",
): Promise<{ status: TranscriptStatus; text?: string; note: string }> {
  if (!entry.audioId) throw Error("该日记没有关联录音文件");
  const requestId = crypto.randomUUID();
  let response: OfflineTranscribeResult;
  try {
    response = await invoke<OfflineTranscribeResult>("offline_transcribe_audio", {
      requestId,
      id: entry.audioId,
      language,
    });
  } catch (err) {
    const msg = String(err);
    const note = msg.includes("不存在") ? "录音源文件已丢失，现有文字记录已保留。" : `本机离线转写失败：${msg}`;
    await updateJournalEntry(entry.id, { transcriptStatus: "failed", transcriptNote: note });
    return { status: "failed", note };
  }

  if (!response?.ok) {
    const status: TranscriptStatus = response?.status === "unavailable" ? "unavailable" : "failed";
    const note = response?.reason || "未检测到可用的本机离线转写模型，未自动上传或切换付费服务。";
    await updateJournalEntry(entry.id, { transcriptStatus: status, transcriptNote: note });
    return { status, note };
  }

  const text = (response.text ?? "").trim();
  const note = text
    ? `本机离线转写完成（${response.engine === "whisper" ? "本地 Whisper" : "Windows 离线语音识别"}）`
    : "本机离线转写完成，但未识别到清晰语音。";
  // 写回前重读数据库最新正文，避免覆盖用户在转写等待期间手写保存的编辑。
  let latestContent = entry.content;
  try {
    const db = Database.get("sqlite:workbench.db");
    const rows = await db.select<DbRow[]>("SELECT content FROM journal_entry WHERE id=$1", [entry.id]);
    if (rows.length) latestContent = String(rows[0].content ?? "");
  } catch { /* fallback to initial content if read fails */ }
  const nextContent = text ? (latestContent ? `${latestContent}\n\n${text}` : text) : latestContent;
  await updateJournalEntry(entry.id, {
    content: nextContent,
    transcriptStatus: "done",
    transcriptNote: note,
  });
  return { status: "done", text, note };
}

export function formatJournalDuration(ms: number | null): string {
  if (!ms || ms <= 0) return "00:00";
  const sec = Math.round(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function useJournalEntries(initializing = false) {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (initializing) return;
    let active = true;
    void listJournalEntries().then((list) => {
      if (active) setEntries(list);
    });
    return () => { active = false; };
  }, [initializing, revision]);

  useEffect(() => {
    const refresh = () => setRevision((n) => n + 1);
    window.addEventListener(JOURNAL_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(JOURNAL_CHANGED_EVENT, refresh);
  }, []);

  return { entries, refresh: () => setRevision((n) => n + 1) };
}
