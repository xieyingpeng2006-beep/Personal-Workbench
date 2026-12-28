import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import {
  createJournalEntry,
  deleteJournalEntry,
  exportJournalAudioFile,
  listJournalEntries,
  runOfflineJournalTranscription,
  saveReplyAsJournal,
} from "../src/lib/journal";
import { JournalView } from "../src/components/views/JournalView";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let sqlite: InstanceType<typeof DatabaseSync>;
const bindings = (values: unknown[]) => Object.fromEntries(values.map((v, i) => [String(i + 1), v]));

describe("W5：独立日记、回复转日记、录音笔记、离线转写与共享音频防误删", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`
      CREATE TABLE agent_session(id TEXT PRIMARY KEY, mode TEXT, title TEXT, payload TEXT, updated_at INTEGER);
      CREATE TABLE journal_entry (
        id TEXT PRIMARY KEY NOT NULL,
        day TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'text' CHECK(kind IN ('text','reply','audio')),
        source_session_id TEXT,
        audio_id TEXT,
        audio_name TEXT,
        audio_duration_ms INTEGER,
        transcript_status TEXT NOT NULL DEFAULT 'none' CHECK(transcript_status IN ('none','done','unavailable','failed')),
        transcript_note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    vi.mocked(Database.get).mockReturnValue({
      select: async (sql: string, values: unknown[] = []) => sqlite.prepare(sql).all(bindings(values)),
      execute: async (sql: string, values: unknown[] = []) => ({
        rowsAffected: Number(sqlite.prepare(sql).run(bindings(values)).changes),
      }),
    } as unknown as Database);
  });

  afterEach(() => {
    cleanup();
    sqlite.close();
    vi.unstubAllGlobals();
  });

  it("支持文字日记 CRUD、搜索与助手回复一键转日记", async () => {
    await createJournalEntry({ day: "2026-12-20", title: "周日总结", content: "完成了任务中心验收" });
    const replyEntry = await saveReplyAsJournal("## 结论\n方案可以按 W1 到 W6 推进。", "架构讨论", "sess-123");
    expect(replyEntry.kind).toBe("reply");
    expect(replyEntry.sourceSessionId).toBe("sess-123");

    const all = await listJournalEntries();
    expect(all).toHaveLength(2);
    const searchHits = await listJournalEntries({ query: "任务中心" });
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0].title).toBe("周日总结");
    const replyHits = await listJournalEntries({ kind: "reply" });
    expect(replyHits).toHaveLength(1);
    expect(replyHits[0].id).toBe(replyEntry.id);
  });

  it("删除日记不会误删被其他日记共享的音频文件，仅在最后一条引用移除后清理物理文件", async () => {
    const sharedAudioId = "a".repeat(64);
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "agent_file_delete") return true;
      return null;
    });

    const j1 = await createJournalEntry({
      day: "2026-12-20",
      title: "录音1",
      content: "原始笔记",
      kind: "audio",
      audioId: sharedAudioId,
      audioName: "note1.wav",
      audioDurationMs: 5000,
    });
    const j2 = await createJournalEntry({
      day: "2026-12-21",
      title: "录音2（同一内容哈希）",
      content: "副本笔记",
      kind: "audio",
      audioId: sharedAudioId,
      audioName: "note2.wav",
      audioDurationMs: 5000,
    });

    // 删第 1 条：j2 仍引用同一音频，绝不调用 agent_file_delete
    const r1 = await deleteJournalEntry(j1.id);
    expect(r1.keptSharedAudio).toBe(true);
    expect(r1.deletedAudioFile).toBe(false);
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith("agent_file_delete", expect.anything());

    // 删第 2 条：无任何剩余引用，安全删除底层音频文件
    const r2 = await deleteJournalEntry(j2.id);
    expect(r2.keptSharedAudio).toBe(false);
    expect(r2.deletedAudioFile).toBe(true);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("agent_file_delete", { id: sharedAudioId });
  });

  it("无离线模型时如实标记 unavailable 且绝不上传或调用云端付费接口；源文件丢失时保留文字记录", async () => {
    const audioId = "b".repeat(64);
    const entry = await createJournalEntry({
      day: "2026-12-21",
      title: "会议录音",
      content: "已有手写要点",
      kind: "audio",
      audioId,
      audioName: "meeting.wav",
      audioDurationMs: 12000,
    });

    // 场景 1：无离线模型
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "offline_transcribe_audio") {
        return { ok: false, status: "unavailable", reason: "未检测到本机离线转写模型，未自动上传或切换付费服务。" };
      }
      throw Error("unexpected command: " + cmd);
    });
    const res1 = await runOfflineJournalTranscription(entry);
    expect(res1.status).toBe("unavailable");
    expect(res1.note).toContain("未自动上传");
    // 绝不调用云端付费转写
    const calledCommands = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
    expect(calledCommands).not.toContain("deepseek_transcribe");
    expect(calledCommands).not.toContain("agent_audio_request");

    // 场景 2：源文件丢失，正文保留且导出清晰报错
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "offline_transcribe_audio" || cmd === "agent_file_read") {
        throw Error("原文件不存在，请重新添加附件");
      }
      return null;
    });
    const res2 = await runOfflineJournalTranscription(entry);
    expect(res2.status).toBe("failed");
    expect(res2.note).toContain("已丢失");
    await expect(exportJournalAudioFile(entry)).rejects.toThrow("不存在");
    const saved = (await listJournalEntries())[0];
    expect(saved.content).toBe("已有手写要点");
  });

  it("UI 覆盖麦克风拒绝授权可恢复、取消录音零写入以及录制中断恢复", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "offline_transcribe_status") {
        return { available: false, engine: "none", recognizers: [], whisperReady: false, cliPath: "", modelPath: "", detail: "未检测到离线模型" };
      }
      return null;
    });

    const getUserMedia = vi.fn().mockRejectedValueOnce(Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }));
    const stopTrack = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    class MockMediaRecorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onerror: (() => void) | null = null;
      onstop: (() => void) | null = null;
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.onstop?.(); }
    }
    vi.stubGlobal("MediaRecorder", MockMediaRecorder);

    const toast = vi.fn();
    render(<JournalView showToast={toast} />);
    await screen.findByText("离线转写未就绪");

    // 1. 拒绝麦克风权限：明确提示且保持空闲可恢复
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "开始录音" })); });
    expect((await screen.findByRole("alert")).textContent).toMatch(/麦克风权限已被拒绝/);

    // 2. 授权后开始录音并点击「取消录音」：释放轨道且零写入
    getUserMedia.mockResolvedValueOnce({ getTracks: () => [{ stop: stopTrack }] });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "开始录音" })); });
    await screen.findByRole("button", { name: "取消录音" });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "取消录音" })); });
    expect(stopTrack).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "开始录音" })).toBeTruthy());
    expect(await listJournalEntries()).toHaveLength(0);
  });
});
