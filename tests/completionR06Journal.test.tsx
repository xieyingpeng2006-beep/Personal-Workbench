import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import { JournalView, resetJournalRetainedStateForTests } from "../src/components/views/JournalView";
import {
  JOURNAL_LEAVE_CANCELLED_EVENT,
  JOURNAL_LEAVE_CONFIRMED_EVENT,
  useNavigation,
} from "../src/hooks/useNavigation";
import {
  encodeJournalWav,
  estimateJournalWavBytes,
  MAX_JOURNAL_AUDIO_MS,
  MAX_JOURNAL_WAV_BYTES,
  readJournalAudioBlob,
  storeJournalWavBytes,
  storeJournalWavFromBuffer,
} from "../src/lib/journal";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let sqlite: InstanceType<typeof DatabaseSync>;
let getUserMediaMock: ReturnType<typeof vi.fn>;
let recorderInstances: FakeMediaRecorder[] = [];
let offlineFrames: number[] = [];
let failJournalInsert = false;
let uploadMode: "ok" | "fail" | "gate" = "ok";
let uploadGate: { promise: Promise<unknown>; resolve: (value: unknown) => void; reject: (reason?: unknown) => void } | null = null;
let uploadId = "a".repeat(64);
const trackStop = vi.fn();
const mediaControl = { clipDurationSec: 0.1, clipLength: 1600 };

const bind = (values: unknown[] = []) => Object.fromEntries(values.map((v, i) => [String(i + 1), v]));

function deferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

class FakeMediaRecorder {
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onerror: (() => void) | null = null;
  onstop: (() => void) | null = null;
  start = vi.fn((_timeslice?: number) => {
    this.state = "recording";
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/webm" }) });
  });
  stop = vi.fn(() => {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.onstop?.();
  });
  constructor() {
    recorderInstances.push(this);
  }
}

class FakeAudioContext {
  async decodeAudioData() {
    return {
      duration: mediaControl.clipDurationSec,
      length: mediaControl.clipLength,
      numberOfChannels: 1,
      sampleRate: 16000,
      getChannelData: () => new Float32Array(mediaControl.clipLength),
    };
  }
  async close() {}
}

class FakeOfflineAudioContext {
  readonly frames: number;
  destination = {};
  constructor(_channels: number, frames: number, _rate: number) {
    this.frames = frames;
    offlineFrames.push(frames);
  }
  createBufferSource() {
    return { buffer: null, connect() {}, start() {} };
  }
  async startRendering() {
    // 用轻量 array-like 代替 30 分钟 Float32Array（28,800,000 帧），编码器只读取 length 与样本。
    const channel = { length: this.frames } as unknown as Float32Array;
    return { getChannelData: () => channel };
  }
}

function installInvoke() {
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    if (cmd === "offline_transcribe_status") {
      return { available: false, engine: "none", recognizers: [], whisperReady: false, cliPath: "", modelPath: "", detail: "无离线模型" };
    }
    if (cmd === "agent_journal_audio_begin") return "upload-r06";
    if (cmd === "agent_journal_audio_append") {
      if (uploadMode === "fail") throw Error("磁盘已满：无法写入录音分块");
      if (uploadMode === "gate" && uploadGate) return uploadGate.promise;
      return 100;
    }
    if (cmd === "agent_journal_audio_finish") return { id: uploadId, bytes: 100 };
    if (cmd === "agent_journal_audio_abort") return null;
    if (cmd === "agent_file_read") return btoa("RIFF-journal-audio");
    if (cmd === "agent_file_delete") return true;
    void args;
    return null;
  });
}

function journalCount() {
  return Number((sqlite.prepare("SELECT COUNT(*) AS c FROM journal_entry").get() as { c: number }).c);
}

async function startRecordingViaUi() {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "开始录音" })); });
  await screen.findByRole("button", { name: "停止并保存" });
}

function JournalHarness({ showToast }: { showToast: (msg: string) => void }) {
  const nav = useNavigation("journal");
  return (
    <div>
      <span data-testid="nav-view">{nav.view}</span>
      <button type="button" onClick={() => nav.setView("todo")}>前往待办</button>
      <button type="button" onClick={() => nav.setView("finance")}>前往资金</button>
      <button type="button" onClick={() => nav.setView("journal")}>返回日记</button>
      {nav.view === "journal" && <JournalView showToast={showToast} />}
    </div>
  );
}

function PendingNavigationProbe() {
  const nav = useNavigation("journal");
  return (
    <div>
      <span data-testid="probe-view">{nav.view}</span>
      <button type="button" onClick={() => nav.setView("todo")}>去待办</button>
      <button type="button" onClick={() => nav.setView("finance")}>去资金</button>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  resetJournalRetainedStateForTests();
  recorderInstances = [];
  offlineFrames = [];
  failJournalInsert = false;
  uploadMode = "ok";
  uploadGate = null;
  uploadId = "a".repeat(64);
  mediaControl.clipDurationSec = 0.1;
  mediaControl.clipLength = 1600;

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
    select: async (sql: string, values: unknown[] = []) => sqlite.prepare(sql).all(bind(values)),
    execute: async (sql: string, values: unknown[] = []) => {
      if (failJournalInsert && /^INSERT INTO journal_entry/i.test(sql.trim())) {
        throw Error("数据库写入失败：journal_entry");
      }
      return { rowsAffected: Number(sqlite.prepare(sql).run(bind(values)).changes) };
    },
  } as unknown as Database);
  installInvoke();

  getUserMediaMock = vi.fn(async () => ({ getTracks: () => [{ stop: trackStop }] }));
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: getUserMediaMock },
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetJournalRetainedStateForTests();
  vi.unstubAllGlobals();
  sqlite.close();
});

describe("R06 日记离页与长录音草稿收口", () => {
  it("R06：迟到的麦克风授权在离页、卸载后立即关闭流且绝不启动录音", async () => {
    const view = render(<JournalView showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");

    // 1. opening 阶段离页：请求立即作废并放行导航，不弹“录音中”对话框
    let grantA!: (stream: unknown) => void;
    getUserMediaMock.mockImplementationOnce(() => new Promise((resolve) => { grantA = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "开始录音" }));
    expect(await screen.findByText("正在请求麦克风权限…")).toBeTruthy();
    expect(window.dispatchEvent(new Event("wb-before-leave-journal", { cancelable: true }))).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect((screen.getByRole("button", { name: "开始录音" }) as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { grantA({ getTracks: () => [{ stop: trackStop }] }); });
    await waitFor(() => expect(trackStop).toHaveBeenCalledTimes(1));
    expect(recorderInstances).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "停止并保存" })).toBeNull();
    view.unmount();

    // 2. 卸载时仍在等待授权：流到达后同样关闭且不启动
    let grantB!: (stream: unknown) => void;
    getUserMediaMock.mockImplementationOnce(() => new Promise((resolve) => { grantB = resolve; }));
    const second = render(<JournalView showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    fireEvent.click(screen.getByRole("button", { name: "开始录音" }));
    await screen.findByText("正在请求麦克风权限…");
    second.unmount();
    await act(async () => { grantB({ getTracks: () => [{ stop: trackStop }] }); });
    await waitFor(() => expect(trackStop).toHaveBeenCalledTimes(2));
    expect(recorderInstances).toHaveLength(0);

    // 3. 正常授权仍能进入录音
    const third = render(<JournalView showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    expect(recorderInstances).toHaveLength(1);
    expect(recorderInstances[0].start).toHaveBeenCalled();
    third.unmount();
    await waitFor(() => expect(trackStop).toHaveBeenCalledTimes(3));
  });

  it("R06：opening 时通过真实导航离页会直接放行并作废请求，迟到流立即关闭且不启动录音", async () => {
    let grant!: (stream: unknown) => void;
    getUserMediaMock.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    fireEvent.click(screen.getByRole("button", { name: "开始录音" }));
    await screen.findByText("正在请求麦克风权限…");

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => { grant({ getTracks: () => [{ stop: trackStop }] }); });
    await waitFor(() => expect(trackStop).toHaveBeenCalledTimes(1));
    expect(recorderInstances).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "返回日记" }));
    await screen.findByText("离线转写未就绪");
    expect((screen.getByRole("button", { name: "开始录音" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("R06：录制中离页给出保存/放弃/留页选择，留页继续录音，停止并保存后离开按最新目标导航", async () => {
    const showToast = vi.fn();
    render(<JournalHarness showToast={showToast} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const first = await screen.findByRole("dialog", { name: "正在录音，离页前请选择" });
    expect(within(first).getByRole("button", { name: "停止并保存后离开" })).toBeTruthy();
    expect(within(first).getByRole("button", { name: "放弃并离开" })).toBeTruthy();
    expect(within(first).getByRole("button", { name: "留在页面" })).toBeTruthy();
    expect(screen.getByTestId("nav-view").textContent).toBe("journal");

    // 留在页面：关闭对话框，录音继续
    fireEvent.click(within(first).getByRole("button", { name: "留在页面" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "停止并保存" })).toBeTruthy();
    expect(screen.getByTestId("nav-view").textContent).toBe("journal");

    // 再次尝试去另一个视图：以最新目标为准，旧 pending 不残留
    fireEvent.click(screen.getByRole("button", { name: "前往资金" }));
    const second = await screen.findByRole("dialog", { name: "正在录音，离页前请选择" });
    fireEvent.click(within(second).getByRole("button", { name: "停止并保存后离开" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("finance"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(journalCount()).toBe(1));
    expect(trackStop).toHaveBeenCalled();
    expect(recorderInstances[0].stop).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith("录音笔记已保存到本机");

    // 返回日记：保存成功后草稿已清空
    fireEvent.click(screen.getByRole("button", { name: "返回日记" }));
    await screen.findByText("离线转写未就绪");
    expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull();
  });

  it("R06：录制中放弃并离开会停止音轨、不写日记也不留下草稿", async () => {
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const dialog = await screen.findByRole("dialog", { name: "正在录音，离页前请选择" });
    fireEvent.click(within(dialog).getByRole("button", { name: "放弃并离开" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));
    expect(journalCount()).toBe(0);
    expect(trackStop).toHaveBeenCalled();
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "agent_journal_audio_begin")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "返回日记" }));
    await screen.findByText("离线转写未就绪");
    expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull();
    expect((screen.getByRole("button", { name: "开始录音" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("R06：录制中选「停止并保存后离开」但保存失败时留在页面并保留草稿", async () => {
    uploadMode = "fail";
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const dialog = await screen.findByRole("dialog", { name: "正在录音，离页前请选择" });
    fireEvent.click(within(dialog).getByRole("button", { name: "停止并保存后离开" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/保存录音失败/));
    expect(screen.getByTestId("nav-view").textContent).toBe("journal");
    expect(screen.getByRole("region", { name: "未保存录音草稿" })).toBeTruthy();
    expect(journalCount()).toBe(0);

    // 草稿保留后可再次选择“重试保存并离开”，成功后继续离页
    uploadMode = "ok";
    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const retry = await screen.findByRole("dialog", { name: "有未保存的录音草稿，离页前请选择" });
    fireEvent.click(within(retry).getByRole("button", { name: "重试保存并离开" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));
    await waitFor(() => expect(journalCount()).toBe(1));
    expect(trackStop).toHaveBeenCalled();
  });

  it("R06：有草稿离页时重试保存失败留在页面并保留草稿，成功后清草稿并离开", async () => {
    uploadMode = "fail";
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    fireEvent.click(screen.getByRole("button", { name: "停止并保存" }));
    await screen.findByRole("region", { name: "未保存录音草稿" });
    expect(journalCount()).toBe(0);

    // 草稿状态同样通过可取消事件阻断（取消时 dispatchEvent 返回 false），并弹决策框
    let allowed = true;
    act(() => { allowed = window.dispatchEvent(new Event("wb-before-leave-journal", { cancelable: true })); });
    expect(allowed).toBe(false);
    const blockedDialog = await screen.findByRole("dialog", { name: "有未保存的录音草稿，离页前请选择" });
    fireEvent.click(within(blockedDialog).getByRole("button", { name: "留在页面" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const first = await screen.findByRole("dialog", { name: "有未保存的录音草稿，离页前请选择" });
    expect(within(first).getByRole("button", { name: "重试保存并离开" })).toBeTruthy();
    expect(within(first).getByRole("button", { name: "放弃并离开" })).toBeTruthy();
    expect(within(first).getByRole("button", { name: "留在页面" })).toBeTruthy();
    expect(within(first).getByRole("button", { name: "暂时离开（保留草稿）" })).toBeTruthy();

    // 留在页面：不丢草稿
    fireEvent.click(within(first).getByRole("button", { name: "留在页面" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("nav-view").textContent).toBe("journal");
    expect(screen.getByRole("region", { name: "未保存录音草稿" })).toBeTruthy();

    // 重试保存并离开：仍然失败 -> 留在页面并保留草稿，不导航
    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const second = await screen.findByRole("dialog", { name: "有未保存的录音草稿，离页前请选择" });
    fireEvent.click(within(second).getByRole("button", { name: "重试保存并离开" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/保存录音失败/));
    expect(screen.getByTestId("nav-view").textContent).toBe("journal");
    expect(screen.getByRole("region", { name: "未保存录音草稿" })).toBeTruthy();
    expect(journalCount()).toBe(0);

    // 恢复写入后再次重试保存并离开：成功入库、清草稿并导航
    uploadMode = "ok";
    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const third = await screen.findByRole("dialog", { name: "有未保存的录音草稿，离页前请选择" });
    fireEvent.click(within(third).getByRole("button", { name: "重试保存并离开" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));
    await waitFor(() => expect(journalCount()).toBe(1));

    fireEvent.click(screen.getByRole("button", { name: "返回日记" }));
    await screen.findByText("离线转写未就绪");
    expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull();
  });

  it("R06：保存失败后暂时离开，重新进入日记页恢复模块级草稿并可重试保存", async () => {
    uploadMode = "fail";
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    fireEvent.click(screen.getByRole("button", { name: "停止并保存" }));
    await screen.findByRole("region", { name: "未保存录音草稿" });
    const draftBefore = screen.getByRole("region", { name: "未保存录音草稿" }).textContent;
    expect(draftBefore).toContain("未保存录音草稿已保留");

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const dialog = await screen.findByRole("dialog", { name: "有未保存的录音草稿，离页前请选择" });
    fireEvent.click(within(dialog).getByRole("button", { name: "暂时离开（保留草稿）" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));
    expect(journalCount()).toBe(0);

    // 重新挂载 JournalView：模块级 retainedDraft 应恢复草稿与失败原因
    fireEvent.click(screen.getByRole("button", { name: "返回日记" }));
    const region = await screen.findByRole("region", { name: "未保存录音草稿" });
    expect(region.textContent).toContain("未保存录音草稿已保留");
    expect(region.textContent).toContain("磁盘已满");
    expect((screen.getByRole("button", { name: "开始录音" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "重试保存" }) as HTMLButtonElement).disabled).toBe(false);

    uploadMode = "ok";
    fireEvent.click(screen.getByRole("button", { name: "重试保存" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull());
    expect(journalCount()).toBe(1);
    expect(screen.getByTestId("nav-view").textContent).toBe("journal");
  });

  it("R06：保存中离页可选择留在页面，保存完成后不会误导航", async () => {
    const gate = deferred<unknown>();
    uploadGate = gate;
    uploadMode = "gate";
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    fireEvent.click(screen.getByRole("button", { name: "停止并保存" }));
    await screen.findByText(/正在编码 16kHz WAV/);

    // 保存中同样返回可取消事件的 false，并弹“留在页面 / 安全离开”决策框
    let allowed = true;
    act(() => { allowed = window.dispatchEvent(new Event("wb-before-leave-journal", { cancelable: true })); });
    expect(allowed).toBe(false);
    const blockedDialog = await screen.findByRole("dialog", { name: "正在保存录音，离页前请选择" });
    fireEvent.click(within(blockedDialog).getByRole("button", { name: "留在页面" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const dialog = await screen.findByRole("dialog", { name: "正在保存录音，离页前请选择" });
    expect(within(dialog).getByRole("button", { name: "留在页面" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "离开（保存将在后台继续，失败会保留草稿）" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "放弃并离开" })).toBeNull();
    expect(screen.getByTestId("nav-view").textContent).toBe("journal");

    fireEvent.click(within(dialog).getByRole("button", { name: "留在页面" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("nav-view").textContent).toBe("journal");

    uploadMode = "ok";
    await act(async () => {
      gate.resolve(100);
      await Promise.resolve();
    });
    await waitFor(() => expect(journalCount()).toBe(1));
    await waitFor(() => expect(screen.queryByText(/正在编码 16kHz WAV/)).toBeNull());
    expect(screen.getByTestId("nav-view").textContent).toBe("journal");
    expect(screen.queryByRole("dialog")).toBeNull();

    // 保存完成后可以正常离页，不再被阻断
    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));
  });

  it("R06：保存中离开后后台保存失败，重新进入日记页仍恢复草稿", async () => {
    const gate = deferred<unknown>();
    uploadGate = gate;
    uploadMode = "gate";
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    fireEvent.click(screen.getByRole("button", { name: "停止并保存" }));
    await screen.findByText(/正在编码 16kHz WAV/);

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const dialog = await screen.findByRole("dialog", { name: "正在保存录音，离页前请选择" });
    fireEvent.click(within(dialog).getByRole("button", { name: "离开（保存将在后台继续，失败会保留草稿）" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));
    expect(screen.queryByRole("dialog")).toBeNull();
    // 已离开到待办页，等待后台保存结束
    uploadMode = "ok";
    await act(async () => {
      gate.reject(new Error("后台写盘失败"));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("agent_journal_audio_abort", { uploadId: "upload-r06" }));
    expect(journalCount()).toBe(0);

    // 重新进入日记页：后台失败产出的草稿必须可见
    fireEvent.click(screen.getByRole("button", { name: "返回日记" }));
    const region = await screen.findByRole("region", { name: "未保存录音草稿" });
    expect(region.textContent).toContain("后台写盘失败");
    expect((screen.getByRole("button", { name: "开始录音" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "重试保存" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull());
    await waitFor(() => expect(journalCount()).toBe(1));
  });

  it("R06：保存中离开且后台保存成功时清掉草稿，不留下过期草稿", async () => {
    const gate = deferred<unknown>();
    uploadGate = gate;
    uploadMode = "gate";
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    fireEvent.click(screen.getByRole("button", { name: "停止并保存" }));
    await screen.findByText(/正在编码 16kHz WAV/);

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const dialog = await screen.findByRole("dialog", { name: "正在保存录音，离页前请选择" });
    fireEvent.click(within(dialog).getByRole("button", { name: "离开（保存将在后台继续，失败会保留草稿）" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));

    uploadMode = "ok";
    await act(async () => {
      gate.resolve(100);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    await waitFor(() => expect(journalCount()).toBe(1));

    fireEvent.click(screen.getByRole("button", { name: "返回日记" }));
    await screen.findByText("离线转写未就绪");
    expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull();
    expect((screen.getByRole("button", { name: "开始录音" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("R06：保存中离开并立即返回日记页，后台保存失败后当前页面实时恢复草稿", async () => {
    const gate = deferred<unknown>();
    uploadGate = gate;
    uploadMode = "gate";
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    fireEvent.click(screen.getByRole("button", { name: "停止并保存" }));
    await screen.findByText(/正在编码 16kHz WAV/);

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const dialog = await screen.findByRole("dialog", { name: "正在保存录音，离页前请选择" });
    fireEvent.click(within(dialog).getByRole("button", { name: "离开（保存将在后台继续，失败会保留草稿）" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));

    // 后台保存尚未完成就重新进入日记页：页面应显示“正在保存”
    fireEvent.click(screen.getByRole("button", { name: "返回日记" }));
    await screen.findByText(/正在编码 16kHz WAV/);
    expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull();

    uploadMode = "ok";
    await act(async () => {
      gate.reject(new Error("后台写盘失败-实时"));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    const region = await screen.findByRole("region", { name: "未保存录音草稿" });
    expect(region.textContent).toContain("后台写盘失败-实时");
    expect((screen.getByRole("button", { name: "开始录音" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "重试保存" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull());
    await waitFor(() => expect(journalCount()).toBe(1));
  });

  it("R06：录制中卸载会释放音轨、停止 recorder 并清理计时器", async () => {
    const clearIntervalSpy = vi.spyOn(window, "clearInterval");
    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
    const view = render(<JournalView showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    const recorder = recorderInstances[0];
    expect(recorder.start).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(recorder.onstop).toBeNull();
    expect(recorder.ondataavailable).toBeNull();
    expect(clearIntervalSpy).toHaveBeenCalled();
    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(journalCount()).toBe(0);
    // 监听器已移除：不再阻断任何导航，也不会在卸载后写入
    expect(window.dispatchEvent(new Event("wb-before-leave-journal", { cancelable: true }))).toBe(true);
    expect(recorder.stop).toHaveBeenCalledTimes(1);
  });

  it("R06：录音意外中断（onerror）会释放音轨与计时器、不写日记且允许重新开始", async () => {
    const clearIntervalSpy = vi.spyOn(window, "clearInterval");
    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
    render(<JournalView showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    const recorder = recorderInstances[0];

    await act(async () => { recorder.onerror?.(); });
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(recorder.onstop).toBeNull();
    expect(clearIntervalSpy).toHaveBeenCalled();
    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/录音意外中断/);
    expect(journalCount()).toBe(0);
    expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull();
    expect((screen.getByRole("button", { name: "开始录音" }) as HTMLButtonElement).disabled).toBe(false);

    await startRecordingViaUi();
    expect(recorderInstances).toHaveLength(2);
    expect(recorderInstances[1].start).toHaveBeenCalledTimes(1);
  });

  it("R06：放弃草稿会复用引用检查，不误删仍被其它日记引用的音频", async () => {
    const sharedId = "d".repeat(64);
    sqlite.prepare(
      `INSERT INTO journal_entry (id, day, title, content, kind, source_session_id, audio_id, audio_name, audio_duration_ms, transcript_status, transcript_note, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run("keeper", "2026-12-22", "已保存共享录音", "", "audio", null, sharedId, "shared.wav", 1000, "none", "", 1, 1);
    sqlite.prepare("INSERT INTO agent_session (id, mode, title, payload, updated_at) VALUES (?,?,?,?,?)")
      .run("sess-1", "work", "会话", JSON.stringify({ audioId: sharedId }), 1);
    expect(journalCount()).toBe(1);

    // 模拟音频已经落盘但日记插入失败：草稿持有 stored.id = sharedId
    uploadId = sharedId;
    failJournalInsert = true;
    render(<JournalHarness showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    fireEvent.click(screen.getByRole("button", { name: "停止并保存" }));
    const draft = await screen.findByRole("region", { name: "未保存录音草稿" });
    expect(draft.textContent).toContain("未保存录音草稿已保留");

    fireEvent.click(screen.getByRole("button", { name: "前往待办" }));
    const dialog = await screen.findByRole("dialog", { name: "有未保存的录音草稿，离页前请选择" });
    fireEvent.click(within(dialog).getByRole("button", { name: "放弃并离开" }));
    await waitFor(() => expect(screen.getByTestId("nav-view").textContent).toBe("todo"));
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "agent_file_delete")).toBe(false);
    expect(journalCount()).toBe(1);
    // 共享音频仍可读取（未被删除）
    const blob = await readJournalAudioBlob(sharedId);
    expect(blob.size).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "返回日记" }));
    await screen.findByText("离线转写未就绪");
    expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull();
    expect(screen.getByText("已保存共享录音")).toBeTruthy();
  });

  it("R06：页面直接放弃无引用草稿需明确确认，确认后才清理落盘音频", async () => {
    uploadId = "f".repeat(64);
    failJournalInsert = true;
    render(<JournalView showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await startRecordingViaUi();
    fireEvent.click(screen.getByRole("button", { name: "停止并保存" }));
    await screen.findByRole("region", { name: "未保存录音草稿" });

    fireEvent.click(screen.getByRole("button", { name: "放弃草稿" }));
    const confirm = await screen.findByRole("dialog", { name: "放弃未保存的录音草稿" });
    expect(within(confirm).getByRole("button", { name: "确认放弃草稿" })).toBeTruthy();
    expect(within(confirm).getByRole("button", { name: "取消" })).toBeTruthy();
    // 取消：草稿仍在
    fireEvent.click(within(confirm).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "未保存录音草稿" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "放弃草稿" }));
    const again = await screen.findByRole("dialog", { name: "放弃未保存的录音草稿" });
    fireEvent.click(within(again).getByRole("button", { name: "确认放弃草稿" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull());
    await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("agent_file_delete", { id: "f".repeat(64) }));
    expect(journalCount()).toBe(0);
  });

  it("R06：useNavigation 记录被阻断的目标视图，确认后继续；取消清理过期 pending 并移除监听", () => {
    const blocker = (event: Event) => event.preventDefault();
    window.addEventListener("wb-before-leave-journal", blocker);
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const view = render(<PendingNavigationProbe />);
    try {
      fireEvent.click(screen.getByRole("button", { name: "去待办" }));
      expect(screen.getByTestId("probe-view").textContent).toBe("journal");
      act(() => { window.dispatchEvent(new Event(JOURNAL_LEAVE_CONFIRMED_EVENT)); });
      expect(screen.getByTestId("probe-view").textContent).toBe("todo");

      fireEvent.click(screen.getByRole("button", { name: "去资金" }));
      expect(screen.getByTestId("probe-view").textContent).toBe("todo");
      act(() => { window.dispatchEvent(new Event(JOURNAL_LEAVE_CANCELLED_EVENT)); });
      act(() => { window.dispatchEvent(new Event(JOURNAL_LEAVE_CONFIRMED_EVENT)); });
      expect(screen.getByTestId("probe-view").textContent).toBe("todo");

      fireEvent.click(screen.getByRole("button", { name: "去资金" }));
      act(() => { window.dispatchEvent(new Event(JOURNAL_LEAVE_CONFIRMED_EVENT)); });
      expect(screen.getByTestId("probe-view").textContent).toBe("finance");

      view.unmount();
      expect(removeSpy.mock.calls.some(([type]) => type === JOURNAL_LEAVE_CONFIRMED_EVENT)).toBe(true);
      expect(removeSpy.mock.calls.some(([type]) => type === JOURNAL_LEAVE_CANCELLED_EVENT)).toBe(true);
    } finally {
      window.removeEventListener("wb-before-leave-journal", blocker);
    }
  });

  it("R06：解码时长轻微超出 30 分钟会被夹紧到上限，超限拒绝，30 分钟 WAV 按 64 MiB 容量完整流式保存", async () => {
    expect(estimateJournalWavBytes(MAX_JOURNAL_AUDIO_MS)).toBe(57_600_044);
    expect(estimateJournalWavBytes(MAX_JOURNAL_AUDIO_MS)).toBeLessThan(MAX_JOURNAL_WAV_BYTES);

    // 0. 专用编码器写出标准 16-bit 单声道 PCM WAV 头
    const smallWav = encodeJournalWav([new Float32Array([0, 0.5, -0.5, 1])], 16000);
    expect(new TextDecoder().decode(smallWav.slice(0, 4))).toBe("RIFF");
    expect(new TextDecoder().decode(smallWav.slice(8, 12))).toBe("WAVE");
    const header = new DataView(smallWav.buffer);
    expect(header.getUint16(20, true)).toBe(1);
    expect(header.getUint16(22, true)).toBe(1);
    expect(header.getUint32(24, true)).toBe(16000);
    expect(header.getUint16(34, true)).toBe(16);
    expect(header.getUint32(40, true)).toBe(8);
    expect(smallWav.byteLength).toBe(52);

    // 1. 超限拒绝与 +2s 容差（边界值）
    await expect(storeJournalWavFromBuffer(new ArrayBuffer(8), MAX_JOURNAL_AUDIO_MS + 2001)).rejects.toThrow(/最长 30 分钟/);
    await expect(storeJournalWavFromBuffer(new ArrayBuffer(8), MAX_JOURNAL_AUDIO_MS + 2000)).resolves.toMatchObject({ durationMs: 100 });
    mediaControl.clipDurationSec = 1802.001;
    mediaControl.clipLength = 1;
    await expect(storeJournalWavFromBuffer(new ArrayBuffer(8), MAX_JOURNAL_AUDIO_MS)).rejects.toThrow(/最长 30 分钟/);

    // 2. 解码 30 分 0.9 秒（调度误差内）：帧数夹紧到 28,800,000，按 64 MiB 容量流式保存
    mediaControl.clipDurationSec = 1800.9;
    mediaControl.clipLength = 1;
    let totalAppended = 0;
    let beginCalls = 0;
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "agent_journal_audio_begin") { beginCalls += 1; return "upload-30m"; }
      if (cmd === "agent_journal_audio_append") {
        const chunk = (args as { chunk: string }).chunk;
        const padding = chunk.endsWith("==") ? 2 : chunk.endsWith("=") ? 1 : 0;
        totalAppended += (chunk.length / 4) * 3 - padding;
        return totalAppended;
      }
      if (cmd === "agent_journal_audio_finish") return { id: "e".repeat(64), bytes: totalAppended };
      if (cmd === "agent_journal_audio_abort") return null;
      return null;
    });
    offlineFrames = [];
    const stored = await storeJournalWavFromBuffer(new ArrayBuffer(8), MAX_JOURNAL_AUDIO_MS + 900);
    expect(beginCalls).toBe(1);
    expect(stored.durationMs).toBe(MAX_JOURNAL_AUDIO_MS);
    expect(offlineFrames).toEqual([MAX_JOURNAL_AUDIO_MS * 16]);
    expect(totalAppended).toBe(estimateJournalWavBytes(MAX_JOURNAL_AUDIO_MS));
    expect(totalAppended).toBeGreaterThan(32 * 1024 * 1024);
    expect(totalAppended).toBeLessThan(MAX_JOURNAL_WAV_BYTES);

    // 3. 落盘字节/时长上限（64 MiB / 30 分钟）
    const oversized = { byteLength: MAX_JOURNAL_WAV_BYTES + 1 } as unknown as Uint8Array;
    await expect(storeJournalWavBytes(oversized, 1000)).rejects.toThrow(/64 MB/);
    await expect(storeJournalWavBytes(new Uint8Array(64), MAX_JOURNAL_AUDIO_MS + 1)).rejects.toThrow(/最长 30 分钟/);
  }, 120000);

  it("R06：30 分钟定时停止只在到达上限时触发并自动保存", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    render(<JournalView showToast={vi.fn()} />);
    // 等待初始异步状态（微任务）与开始录音；不依赖被 fake 的 setTimeout。
    await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "开始录音" }));
    await act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
    expect(screen.getByRole("button", { name: "停止并保存" })).toBeTruthy();
    const recorder = recorderInstances[0];
    expect(recorder.start).toHaveBeenCalledTimes(1);

    act(() => { vi.advanceTimersByTime(MAX_JOURNAL_AUDIO_MS - 1); });
    expect(recorder.stop).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(recorder.stop).toHaveBeenCalledTimes(1);

    await act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); });
    expect(journalCount()).toBe(1);
    expect(screen.queryByRole("button", { name: "停止并保存" })).toBeNull();
  });
});
