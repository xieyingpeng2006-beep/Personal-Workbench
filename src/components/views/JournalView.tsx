import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { useLocale } from "../../lib/locale";
import {
  createJournalEntry,
  deleteJournalEntry,
  removeUnusedJournalAudio,
  exportJournalAudioFile,
  fetchOfflineTranscribeStatus,
  formatJournalDuration,
  MAX_JOURNAL_AUDIO_MS,
  readJournalAudioBlob,
  registerRetainedDraftAudioId,
  runOfflineJournalTranscription,
  storeJournalWavFromBuffer,
  updateJournalEntry,
  useJournalEntries,
  type JournalEntry,
  type JournalKind,
  type OfflineTranscribeStatus,
} from "../../lib/journal";
import { todayStr, type ViewKey } from "../../lib/types";
import { Icon } from "../../lib/icons";
import { Empty, Tag } from "../ui";
import {
  JOURNAL_BEFORE_LEAVE_EVENT,
  cancelJournalLeave,
  confirmJournalLeave,
} from "../../hooks/useNavigation";

const KIND_LABELS: Record<JournalKind, string> = {
  text: "文字日记",
  reply: "助手回复",
  audio: "录音笔记",
};

interface RecordingDraft {
  blob: Blob;
  durationMs: number;
  mimeType: string;
  error: string;
  autoLimited?: boolean;
  stored?: { id: string; bytes: number; name: string; durationMs: number };
}

interface RetainedJournalState {
  draft: RecordingDraft | null;
  saving: boolean;
}

/**
 * 未保存草稿与后台保存状态放在模块级：保存失败后离开再回到日记页、或保存中离开后
 * 异步失败，都必须能恢复/更新同一份草稿，而不是留在已卸载组件的局部 state 里。
 */
let retainedState: RetainedJournalState = { draft: null, saving: false };
const retainedListeners = new Set<() => void>();

function updateRetainedState(patch: Partial<RetainedJournalState>) {
  const prevId = retainedState.draft?.stored?.id;
  retainedState = { ...retainedState, ...patch };
  const nextId = retainedState.draft?.stored?.id;
  if (prevId !== nextId) {
    if (prevId) registerRetainedDraftAudioId(prevId, false);
    if (nextId) registerRetainedDraftAudioId(nextId, true);
  }
  for (const listener of [...retainedListeners]) listener();
}

export function hasRetainedJournalWork(): boolean {
  return !!retainedState.draft || retainedState.saving;
}

export function subscribeJournalRetainedWork(listener: () => void) {
  retainedListeners.add(listener);
  return () => { retainedListeners.delete(listener); };
}

function subscribeRetainedState(listener: () => void) {
  retainedListeners.add(listener);
  return () => { retainedListeners.delete(listener); };
}

function getRetainedStateSnapshot() {
  return retainedState;
}

/** 仅用于测试隔离：清空模块级草稿与后台保存标记。 */
export function resetJournalRetainedStateForTests() {
  const prevId = retainedState.draft?.stored?.id;
  if (prevId) registerRetainedDraftAudioId(prevId, false);
  retainedState = { draft: null, saving: false };
  for (const listener of [...retainedListeners]) listener();
}

type LeaveDialogState =
  | { kind: "recording"; target: ViewKey | null }
  | { kind: "saving"; target: ViewKey | null }
  | { kind: "draft"; target: ViewKey | null };

function JournalDialog({
  title,
  description,
  onDismiss,
  busy = false,
  children,
}: {
  title: string;
  description: string;
  onDismiss: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const descriptionId = useId();
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        event.stopPropagation();
        dismissRef.current();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, [busy]);
  return createPortal(
    <div
      className="modal-mask show centered-confirm-mask"
      onClick={(event) => { if (event.target === event.currentTarget && !busy) dismissRef.current(); }}
    >
      <div
        ref={dialogRef}
        className="modal centered-confirm-dialog journal-leave-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <h3 id={headingId}>{title}</h3>
        <p id={descriptionId} className="journal-leave-desc">{description}</p>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function JournalView({
  showToast,
}: {
  showToast: (msg: string) => void;
}) {
  const { t: ui, locale } = useLocale();
  const { entries } = useJournalEntries();

  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"" | JournalKind>("");
  const [dayFilter, setDayFilter] = useState("");

  // 文字日记编辑器
  const [editingId, setEditingId] = useState<string | null>(null);
  const [day, setDay] = useState(todayStr());
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);

  // 录音与麦克风权限状态
  const [micState, setMicState] = useState<"unknown" | "granted" | "denied" | "unsupported">("unknown");
  const [recordingState, setRecordingState] = useState<"idle" | "opening" | "recording" | "saving">("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recError, setRecError] = useState("");
  const retained = useSyncExternalStore(subscribeRetainedState, getRetainedStateSnapshot, getRetainedStateSnapshot);
  const pendingDraft = retained.draft;
  const effectiveRecordingState = recordingState === "idle" && retained.saving ? "saving" : recordingState;
  const [leaveDialog, setLeaveDialog] = useState<LeaveDialogState | null>(null);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const blockedNavigationRef = useRef(false);
  const opening = useRef(0);
  const mountedRef = useRef(true);
  const leaveAfterSaveRef = useRef<{ target: ViewKey | null } | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const cancelledRef = useRef(false);
  const stoppingModeRef = useRef<"save" | "cancel" | null>(null);
  const autoLimitedRef = useRef(false);
  const tickTimerRef = useRef<number | null>(null);
  const limitTimerRef = useRef<number | null>(null);

  // 回放状态
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const playTokenRef = useRef(0);

  // 离线转写状态与可选本地 Whisper 配置
  const [asrStatus, setAsrStatus] = useState<OfflineTranscribeStatus | null>(null);
  const [transcribingId, setTranscribingId] = useState<string | null>(null);
  const [showAsrConfig, setShowAsrConfig] = useState(false);
  const [cliPath, setCliPath] = useState("");
  const [modelPath, setModelPath] = useState("");
  const [asrMsg, setAsrMsg] = useState("");

  // 删除确认
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refreshAsrStatus = useCallback(async () => {
    try {
      const info = await fetchOfflineTranscribeStatus();
      if (!info) return;
      setAsrStatus(info);
      setCliPath(info.cliPath ?? "");
      setModelPath(info.modelPath ?? "");
    } catch {
      /* ignore unavailable offline transcription probe */
    }
  }, []);

  useEffect(() => {
    void refreshAsrStatus();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMicState("unsupported");
    } else if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (status.state === "granted") setMicState("granted");
          else if (status.state === "denied") setMicState("denied");
        })
        .catch(() => {});
    }
  }, [refreshAsrStatus]);

  const stopPlayback = useCallback(() => {
    ++playTokenRef.current;
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.src = "";
      audioElRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPlayingId(null);
  }, []);

  const cleanupRecorder = useCallback(() => {
    if (tickTimerRef.current !== null) {
      window.clearInterval(tickTimerRef.current);
      tickTimerRef.current = null;
    }
    if (limitTimerRef.current !== null) {
      window.clearTimeout(limitTimerRef.current);
      limitTimerRef.current = null;
    }
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec) {
      rec.ondataavailable = null;
      rec.onerror = null;
      rec.onstop = null;
      if (rec.state !== "inactive") {
        try { rec.stop(); } catch { /* ignore */ }
      }
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    chunksRef.current = [];
  }, []);

  useEffect(() => {
    const leave = (event: Event) => {
      if (effectiveRecordingState === "opening") {
        // 还没拿到麦克风流：立即作废请求并允许继续离页；迟到的流会被立即关闭。
        ++opening.current;
        cancelledRef.current = true;
        setRecordingState("idle");
        setElapsedMs(0);
        return;
      }
      const kind: LeaveDialogState["kind"] | null =
        effectiveRecordingState === "recording"
          ? "recording"
          : effectiveRecordingState === "saving"
            ? "saving"
            : pendingDraft
              ? "draft"
              : null;
      if (!kind) return;
      blockedNavigationRef.current = true;
      event.preventDefault();
      const detail = (event as CustomEvent<{ target?: ViewKey | null }>).detail;
      setLeaveDialog({ kind, target: detail?.target ?? null });
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (effectiveRecordingState !== "idle" || pendingDraft) { e.preventDefault(); e.returnValue = true; }
    };
    window.addEventListener(JOURNAL_BEFORE_LEAVE_EVENT, leave);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener(JOURNAL_BEFORE_LEAVE_EVENT, leave);
      window.removeEventListener("beforeunload", unload);
    };
  }, [effectiveRecordingState, pendingDraft]);

  // 对话框打开期间状态变化（30 分钟自动停止、后台保存完成/失败等）时关闭过期对话框，
  // 并清掉被阻断的旧目标，避免稍后误导航。
  useEffect(() => {
    if (!leaveDialog || leaveBusy) return;
    const stale =
      (leaveDialog.kind === "recording" && effectiveRecordingState !== "recording")
      || (leaveDialog.kind === "saving" && effectiveRecordingState !== "saving")
      || (leaveDialog.kind === "draft" && !pendingDraft);
    if (!stale) return;
    setLeaveDialog(null);
    cancelJournalLeave();
  }, [leaveDialog, effectiveRecordingState, pendingDraft, leaveBusy]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      ++opening.current;
      cancelledRef.current = true;
      leaveAfterSaveRef.current = null;
      cleanupRecorder();
      stopPlayback();
      if (blockedNavigationRef.current) {
        blockedNavigationRef.current = false;
        cancelJournalLeave();
      }
    };
  }, [cleanupRecorder, stopPlayback]);

  const persistAudioDraft = useCallback(async (draft: {
    blob: Blob;
    durationMs: number;
    mimeType: string;
    autoLimited?: boolean;
    stored?: { id: string; bytes: number; name: string; durationMs: number };
  }, leaveAfter: { target: ViewKey | null } | null = null): Promise<boolean> => {
    if (retainedState.saving) return false;
    // 统一以 leaveAfterSaveRef 为准，这样保存期间用户点击“留在页面”即可真正取消保存后强跳。
    leaveAfterSaveRef.current = leaveAfter;
    updateRetainedState({ saving: true });
    setRecordingState("saving");
    setRecError("");
    let stored = draft.stored;
    let trimmed = false;
    let failure = "";
    let succeeded = false;
    try {
      if (!stored) {
        const buffer = typeof draft.blob.arrayBuffer === "function"
          ? await draft.blob.arrayBuffer()
          : await new Response(draft.blob).arrayBuffer();
        const saved = await storeJournalWavFromBuffer(buffer, draft.durationMs, draft.autoLimited ? { clampToLimit: true } : undefined);
        stored = saved;
        trimmed = !!saved.trimmed;
      }
      await createJournalEntry({
        day: todayStr(),
        title: stored.name.replace(/\.wav$/i, ""),
        content: "",
        kind: "audio",
        audioId: stored.id,
        audioName: stored.name,
        audioDurationMs: stored.durationMs,
        transcriptStatus: "none",
      });
      succeeded = true;
    } catch (err) {
      failure = String(err);
    }
    if (succeeded) {
      const targetAfter = leaveAfterSaveRef.current;
      leaveAfterSaveRef.current = null;
      // 保存成功：清掉模块级草稿与后台保存标记；只有用户明确选了“保存后离开”且未改选“留页”才继续导航。
      updateRetainedState({ draft: null, saving: false });
      setRecordingState("idle");
      showToast(trimmed
        ? ui("已达到 30 分钟上限，已自动保留前 30 分钟并保存到本机", "Reached 30-minute limit; saved the first 30 minutes locally.")
        : ui("录音笔记已保存到本机", "Audio journal saved locally."));
      if (targetAfter && mountedRef.current) confirmJournalLeave(targetAfter.target);
      return true;
    }
    leaveAfterSaveRef.current = null;
    // 保存失败：草稿写回模块级状态并留在当前页面（不派发离页确认）。
    updateRetainedState({
      draft: {
        blob: draft.blob,
        durationMs: draft.durationMs,
        mimeType: draft.mimeType,
        autoLimited: draft.autoLimited,
        error: failure,
        ...(stored ? { stored } : {}),
      },
      saving: false,
    });
    setRecordingState("idle");
    setRecError(ui("保存录音失败，录音草稿已保留在内存中，可点击「重试保存」或「导出原始音频」：", "Failed to save recording; draft retained for retry or export: ") + failure);
    showToast(ui("保存录音失败，已保留录音草稿：", "Save recording failed; draft kept: ") + failure);
    return false;
  }, [showToast, ui]);

  const exportPendingDraft = () => {
    if (!pendingDraft) return;
    const ext = pendingDraft.mimeType.includes("wav") ? "wav" : pendingDraft.mimeType.includes("ogg") ? "ogg" : "webm";
    const url = URL.createObjectURL(pendingDraft.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `未保存录音草稿-${todayStr()}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(ui("已导出未保存录音草稿", "Exported unsaved recording draft."));
  };

  const discardPendingDraftNow = async () => {
    const draft = retainedState.draft;
    if (!draft) return;
    const orphanId = draft.stored?.id;
    updateRetainedState({ draft: null });
    setRecError("");
    if (orphanId) {
      // removeUnusedJournalAudio 会先核对其它日记/会话引用，共享音频不会被误删。
      await removeUnusedJournalAudio(orphanId).catch(() => {});
    }
    showToast(ui("已放弃未保存录音草稿", "Discarded unsaved recording draft."));
  };

  const startRecording = async () => {
    if (effectiveRecordingState !== "idle") return;
    if (pendingDraft) {
      setRecError(ui("请先对上一条未保存录音草稿执行「重试保存」「导出原始音频」或「放弃草稿」。", "Resolve the pending unsaved draft before starting a new recording."));
      return;
    }
    setRecError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMicState("unsupported");
      setRecError(ui("当前运行环境不支持麦克风录音。", "Microphone recording is unavailable in this environment."));
      return;
    }
    leaveAfterSaveRef.current = null;
    cancelledRef.current = false;
    const token = ++opening.current;
    setRecordingState("opening");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (token !== opening.current || cancelledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        if (token === opening.current) setRecordingState("idle");
        return;
      }
      setMicState("granted");
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        if (Date.now() - startedAtRef.current >= MAX_JOURNAL_AUDIO_MS && recorderRef.current && recorderRef.current.state !== "inactive" && stoppingModeRef.current !== "cancel") {
          autoLimitedRef.current = true;
          recorderRef.current.stop();
        }
      };
      recorder.onerror = () => {
        leaveAfterSaveRef.current = null;
        stoppingModeRef.current = null;
        autoLimitedRef.current = false;
        cleanupRecorder();
        setRecordingState("idle");
        setElapsedMs(0);
        if (blockedNavigationRef.current) {
          blockedNavigationRef.current = false;
          cancelJournalLeave();
        }
        setRecError(ui("录音意外中断，请检查麦克风设备后重试。", "Recording was interrupted. Check your microphone and try again."));
      };
      recorder.onstop = async () => {
        const wasCancelled = cancelledRef.current || stoppingModeRef.current === "cancel";
        const wasAutoLimited = autoLimitedRef.current;
        const chunks = chunksRef.current.slice();
        const durationMs = Math.max(0, Date.now() - startedAtRef.current);
        const mimeType = recorder.mimeType || "audio/webm";
        const leaveAfter = leaveAfterSaveRef.current;
        leaveAfterSaveRef.current = null;
        stoppingModeRef.current = null;
        autoLimitedRef.current = false;
        cleanupRecorder();
        setElapsedMs(0);
        if (wasCancelled) {
          setRecordingState("idle");
          showToast(ui("已取消录音，未写入文件", "Recording cancelled."));
          return;
        }
        if (!chunks.length) {
          setRecordingState("idle");
          if (blockedNavigationRef.current) {
            blockedNavigationRef.current = false;
            cancelJournalLeave();
          }
          setRecError(ui("未采集到有效音频数据，请确认麦克风未被静音后重试。", "No audio data captured."));
          return;
        }
        const blob = new Blob(chunks, { type: mimeType });
        await persistAudioDraft({ blob, durationMs, mimeType, autoLimited: wasAutoLimited }, leaveAfter);
      };

      stoppingModeRef.current = null;
      autoLimitedRef.current = false;
      startedAtRef.current = Date.now();
      recorder.start(500);
      setRecordingState("recording");
      tickTimerRef.current = window.setInterval(() => {
        setElapsedMs(Date.now() - startedAtRef.current);
      }, 250);
      limitTimerRef.current = window.setTimeout(() => {
        if (recorderRef.current && recorderRef.current.state !== "inactive" && stoppingModeRef.current !== "cancel") {
          autoLimitedRef.current = true;
          recorderRef.current.stop();
        }
      }, MAX_JOURNAL_AUDIO_MS);
    } catch (err) {
      leaveAfterSaveRef.current = null;
      if (token !== opening.current) return;
      cleanupRecorder();
      setRecordingState("idle");
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError" || /denied|permission/i.test(String(err))) {
        setMicState("denied");
        setRecError(ui("麦克风权限已被拒绝。请在系统隐私设置中允许麦克风后重试，本次不会上传任何数据。", "Microphone permission was denied. Enable it in system settings and retry."));
      } else {
        setRecError(ui("无法启动麦克风录音：", "Could not start recording: ") + String(err));
      }
    }
  };

  const stopAndSaveRecording = () => {
    if (stoppingModeRef.current === "cancel") return;
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      stoppingModeRef.current = "save";
      cancelledRef.current = false;
      rec.stop();
      return;
    }
    if (rec) {
      // stop() 已发出、onstop 尚未到达：仅在未触发取消时保持等待。
      if (!cancelledRef.current) stoppingModeRef.current = "save";
      return;
    }
    leaveAfterSaveRef.current = null;
    stoppingModeRef.current = null;
    cleanupRecorder();
    setRecordingState("idle");
    setElapsedMs(0);
    setRecError(ui("录音已结束，未找到可保存的数据，请重新录音。", "No recording data found to save. Please record again."));
  };

  const cancelRecording = () => {
    ++opening.current;
    stoppingModeRef.current = "cancel";
    cancelledRef.current = true;
    leaveAfterSaveRef.current = null;
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      rec.stop();
    } else if (!rec) {
      stoppingModeRef.current = null;
      cleanupRecorder();
      setRecordingState("idle");
      setElapsedMs(0);
    }
  };

  const stayOnPage = () => {
    leaveAfterSaveRef.current = null;
    blockedNavigationRef.current = false;
    setLeaveDialog(null);
    cancelJournalLeave();
  };

  const handleRecordingStopAndSaveLeave = () => {
    const dialog = leaveDialog;
    if (!dialog || dialog.kind !== "recording" || leaveBusy) return;
    leaveAfterSaveRef.current = { target: dialog.target };
    setLeaveDialog(null);
    stopAndSaveRecording();
  };

  const handleRecordingDiscardLeave = () => {
    const dialog = leaveDialog;
    if (!dialog || dialog.kind !== "recording" || leaveBusy) return;
    setLeaveDialog(null);
    cancelRecording();
    confirmJournalLeave(dialog.target);
  };

  const handleSavingLeave = () => {
    const dialog = leaveDialog;
    if (!dialog || dialog.kind !== "saving" || leaveBusy) return;
    setLeaveDialog(null);
    confirmJournalLeave(dialog.target);
  };

  const handleDraftRetrySaveLeave = () => {
    const dialog = leaveDialog;
    if (!dialog || dialog.kind !== "draft" || leaveBusy || !pendingDraft || retainedState.saving) return;
    setLeaveDialog(null);
    void persistAudioDraft(pendingDraft, { target: dialog.target });
  };

  const handleDraftTemporaryLeave = () => {
    const dialog = leaveDialog;
    if (!dialog || dialog.kind !== "draft" || leaveBusy || retainedState.saving) return;
    setLeaveDialog(null);
    confirmJournalLeave(dialog.target);
  };

  const handleDraftDiscardLeave = async () => {
    const dialog = leaveDialog;
    if (!dialog || dialog.kind !== "draft" || leaveBusy || retainedState.saving) return;
    setLeaveBusy(true);
    try {
      await discardPendingDraftNow();
      setLeaveDialog(null);
      confirmJournalLeave(dialog.target);
    } finally {
      setLeaveBusy(false);
    }
  };

  const retryPendingDraft = () => {
    if (!pendingDraft || retainedState.saving) return;
    void persistAudioDraft(pendingDraft, null);
  };

  const confirmDiscardPendingDraft = async () => {
    setDiscardConfirmOpen(false);
    await discardPendingDraftNow();
  };

  const togglePlay = async (entry: JournalEntry) => {
    if (!entry.audioId) return;
    if (playingId === entry.id) {
      stopPlayback();
      return;
    }
    stopPlayback();
    const token = playTokenRef.current;
    setBusyId(entry.id);
    try {
      const blob = await readJournalAudioBlob(entry.audioId);
      if (!mountedRef.current || token !== playTokenRef.current) return;
      const url = URL.createObjectURL(blob);
      const el = new Audio(url);
      audioUrlRef.current = url;
      audioElRef.current = el;
      setPlayingId(entry.id);
      el.onended = () => { if (token === playTokenRef.current) stopPlayback(); };
      el.onerror = () => {
        if (token !== playTokenRef.current) return;
        stopPlayback();
        showToast(ui("录音回放失败，音频可能已损坏", "Audio playback failed."));
      };
      await el.play();
    } catch (err) {
      if (!mountedRef.current || token !== playTokenRef.current) return;
      stopPlayback();
      const msg = String(err);
      showToast(
        msg.includes("不存在")
          ? ui("录音源文件已丢失，文字记录仍已保留", "Audio source file is missing. Text notes are preserved.")
          : ui("无法回放录音：", "Could not play audio: ") + msg,
      );
    } finally {
      if (mountedRef.current && token === playTokenRef.current) setBusyId(null);
    }
  };

  const handleOfflineTranscribe = async (entry: JournalEntry) => {
    if (transcribingId || !entry.audioId) return;
    setTranscribingId(entry.id);
    try {
      const result = await runOfflineJournalTranscription(entry, locale === "en" ? "en-US" : "zh-CN");
      showToast(result.note);
    } catch (err) {
      showToast(ui("离线转写未完成：", "Offline transcription error: ") + String(err));
    } finally {
      setTranscribingId(null);
    }
  };

  const handleExportAudio = async (entry: JournalEntry) => {
    setBusyId(entry.id);
    try {
      const savedPath = await exportJournalAudioFile(entry);
      if (savedPath) showToast(ui("录音已导出到：", "Audio exported to: ") + savedPath);
    } catch (err) {
      const msg = String(err);
      showToast(
        msg.includes("不存在")
          ? ui("录音源文件已丢失，无法导出音频", "Audio source file is missing and cannot be exported.")
          : ui("导出音频失败：", "Audio export failed: ") + msg,
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveText = async () => {
    if (saving) return;
    if (!content.trim() && !editingId) {
      showToast(ui("请填写日记正文", "Enter journal text first."));
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await updateJournalEntry(editingId, { day, title, content });
        showToast(ui("日记已更新", "Journal entry updated."));
      } else {
        await createJournalEntry({ day, title: title || `${day} 日记`, content, kind: "text" });
        showToast(ui("日记已保存", "Journal entry saved."));
      }
      setEditingId(null);
      setTitle("");
      setContent("");
      setDay(todayStr());
    } catch (err) {
      showToast(ui("保存日记失败：", "Save failed: ") + String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entry: JournalEntry) => {
    if (playingId === entry.id) stopPlayback();
    setBusyId(entry.id);
    try {
      const res = await deleteJournalEntry(entry.id, { removeUnreferencedAudio: true });
      setRemovingId(null);
      if (editingId === entry.id) {
        setEditingId(null);
        setTitle("");
        setContent("");
      }
      if (res.keptSharedAudio) {
        showToast(ui("已删除该日记；底层音频仍被其他记录引用，已安全保留", "Entry deleted. Shared audio file was preserved."));
      } else if (res.failedAudioDelete) {
        showToast(ui("日记已删除，底层音频暂未能清理，可在「设置 → 数据与备份」中重试清理", "Entry deleted, audio cleanup deferred to Settings."));
      } else if (res.deletedAudioFile) {
        showToast(ui("已删除日记及其无引用的录音文件", "Entry and unreferenced audio deleted."));
      } else {
        showToast(ui("日记已删除", "Journal entry deleted."));
      }
    } catch (err) {
      showToast(ui("删除失败：", "Delete failed: ") + String(err));
    } finally {
      setBusyId(null);
    }
  };

  const pickAsrFile = async (kind: "cli" | "model") => {
    setAsrMsg("");
    try {
      const selected = await invoke<string | null>("pick_offline_asr_file", { kind });
      if (!selected) return;
      if (kind === "cli") setCliPath(selected);
      else setModelPath(selected);
    } catch (err) {
      setAsrMsg(String(err));
    }
  };

  const saveAsrConfig = async () => {
    setAsrMsg("");
    try {
      await invoke("offline_asr_config", { cliPath, modelPath });
      await refreshAsrStatus();
      setAsrMsg(ui("本机离线转写配置已保存", "Offline transcription config saved."));
    } catch (err) {
      setAsrMsg(String(err));
    }
  };

  const filtered = useMemo(() => {
    const terms = query.normalize("NFKC").trim().toLowerCase().split(/\s+/u).filter(Boolean);
    return entries.filter((e) => {
      if (kindFilter && e.kind !== kindFilter) return false;
      if (dayFilter && e.day !== dayFilter) return false;
      if (terms.length) {
        const hay = `${e.title} ${e.content} ${e.audioName ?? ""} ${e.day}`.normalize("NFKC").toLowerCase();
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [entries, query, kindFilter, dayFilter]);

  const leaveTitle = leaveDialog?.kind === "recording"
    ? ui("正在录音，离页前请选择", "Recording in progress — choose how to leave")
    : leaveDialog?.kind === "saving"
      ? ui("正在保存录音，离页前请选择", "Saving recording — choose how to leave")
      : leaveDialog?.kind === "draft"
        ? ui("有未保存的录音草稿，离页前请选择", "Unsaved recording draft — choose how to leave")
        : "";
  const leaveDescription = leaveDialog?.kind === "recording"
    ? ui(
        "本次录音尚未保存。选择「停止并保存后离开」会先保存到日记再继续离页；保存失败会留在当前页面并保留草稿。选择「放弃并离开」会丢弃本次录音，不写入任何日记。",
        "This recording is not saved yet. Stop & save will save it before leaving; if saving fails you will stay here with a retained draft. Discard will throw the recording away without writing an entry.",
      )
    : leaveDialog?.kind === "saving"
      ? ui(
          "录音正在编码并写入本机。可以留在页面等待保存完成；也可以离开，保存会在后台继续，失败时草稿会保留在当前应用会话中，重新进入日记页后可重试保存或导出。",
          "The recording is being encoded and written locally. Stay to wait, or leave while saving continues in the background; on failure the draft is kept in this app session for retry or export after returning to the journal page.",
        )
      : leaveDialog?.kind === "draft"
        ? ui(
            "这条录音尚未保存到日记。可以重试保存并在成功后离开；也可以暂时离开（草稿仅保留在当前应用会话的内存中，重新进入日记页时恢复）；或放弃草稿后离开。保存失败会留在当前页面并保留草稿。",
            "This recording is not saved to a journal entry yet. Retry saving and leave on success, leave for now (the draft is kept in this app session's memory and restored when you return), or discard it. A failed save keeps you on this page with the draft.",
          )
        : "";

  return (
    <section className="view journal-view">
      <div className="card">
        <div className="card-h">
          <h2><Icon name="mic" size={20} />{ui("录音笔记与本机离线转写", "Audio Journal & Offline Transcription")}</h2>
          <button type="button" className="btn btn-sm btn-ghost" aria-expanded={showAsrConfig} onClick={() => setShowAsrConfig((v) => !v)}>
            {ui("离线引擎配置", "Offline engine")}
          </button>
        </div>

        <div className="journal-recorder-bar">
          <div className="journal-recorder-status">
            <span className={"journal-rec-dot" + (effectiveRecordingState === "recording" ? " live" : "")} aria-hidden="true" />
            <strong className="journal-rec-timer">{formatJournalDuration(elapsedMs)}</strong>
            <span className="muted">
              {effectiveRecordingState === "opening"
                ? ui("正在请求麦克风权限…", "Requesting microphone…")
                : effectiveRecordingState === "recording"
                  ? ui("正在本机录音（最长 30 分钟，不自动上传）", "Recording locally (max 30 min)")
                  : effectiveRecordingState === "saving"
                    ? ui("正在编码 16kHz WAV 并写入本机受控库…", "Encoding WAV & saving locally…")
                    : micState === "denied"
                      ? ui("麦克风权限已被拒绝，请在系统设置中授权后重试", "Microphone permission denied")
                      : micState === "unsupported"
                        ? ui("当前环境不支持麦克风录音", "Microphone unsupported")
                        : ui("录音以 WAV 保存在本机私有目录，可回放、导出或离线转写", "Saved locally as WAV; supports playback, export, and offline transcription")}
            </span>
          </div>
          <div className="journal-recorder-actions">
            {effectiveRecordingState === "recording" ? (
              <>
                <button type="button" className="btn btn-primary btn-sm" onClick={stopAndSaveRecording}>
                  {ui("停止并保存", "Stop & save")}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={cancelRecording}>
                  {ui("取消录音", "Cancel")}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={effectiveRecordingState !== "idle" || micState === "unsupported" || !!pendingDraft}
                onClick={() => void startRecording()}
              >
                <Icon name="mic" size={16} />{ui("开始录音", "Start recording")}
              </button>
            )}
          </div>
        </div>

        {pendingDraft && (
          <div className="journal-draft-recovery" role="region" aria-label={ui("未保存录音草稿", "Unsaved recording draft")} style={{ marginTop: 10, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <div>
                <strong>{ui("未保存录音草稿已保留", "Unsaved recording draft preserved")}</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  {ui(`时长 ${formatJournalDuration(pendingDraft.durationMs)} · 原始数据仅保留在当前应用会话内存中，关闭应用后会丢失，入库成功后自动清理`, `Duration ${formatJournalDuration(pendingDraft.durationMs)} · Kept only in this app session (lost on exit) until saved`)}
                </div>
                {pendingDraft.error && !recError && (
                  <div className="journal-draft-error">
                    {ui("上次保存失败：", "Last save failed: ")}{pendingDraft.error}
                  </div>
                )}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={effectiveRecordingState !== "idle"}
                  onClick={retryPendingDraft}
                >
                  {ui("重试保存", "Retry save")}
                </button>
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  disabled={effectiveRecordingState !== "idle"}
                  onClick={exportPendingDraft}
                >
                  {ui("导出原始音频", "Export raw audio")}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={effectiveRecordingState !== "idle"}
                  onClick={() => setDiscardConfirmOpen(true)}
                >
                  {ui("放弃草稿", "Discard draft")}
                </button>
              </div>
            </div>
          </div>
        )}

        {recError && <p role="alert" className="agent-picker-error" style={{ marginTop: 8 }}>{recError}</p>}

        <div className="journal-asr-status" role="status">
          <Tag cls={asrStatus?.available ? "tag-income" : "tag-soft"}>
            {asrStatus?.available ? ui("离线转写就绪", "Offline ASR ready") : ui("离线转写未就绪", "Offline ASR unavailable")}
          </Tag>
          <span className="muted">{asrStatus?.detail || ui("正在检测本机离线转写能力…", "Checking local offline ASR…")}</span>
        </div>

        {showAsrConfig && (
          <div className="journal-asr-config">
            <p className="muted" style={{ margin: "0 0 8px", fontSize: 12 }}>
              {ui("可选配置本机 Whisper CLI（如 whisper-cli.exe）与本地 GGML 模型路径；留空时尝试 Windows 本机离线语音包。绝不会自动上传到云端付费服务。",
                "Optional: configure local whisper-cli executable and GGML model path. Falls back to Windows local SAPI when installed; never uploads to cloud.")}
            </p>
            <div className="journal-asr-fields">
              <label className="field">
                {ui("本机 Whisper 程序路径（可选）", "Local Whisper CLI path (optional)")}
                <div style={{ display: "flex", gap: 6 }}>
                  <input className="input" style={{ flex: 1 }} value={cliPath} onChange={(e) => setCliPath(e.target.value)} placeholder="D:\tools\whisper-cli.exe" />
                  <button type="button" className="btn btn-sm btn-soft" onClick={() => void pickAsrFile("cli")}>{ui("浏览…", "Browse…")}</button>
                </div>
              </label>
              <label className="field">
                {ui("本地 GGML 模型路径（可选）", "Local GGML model path (optional)")}
                <div style={{ display: "flex", gap: 6 }}>
                  <input className="input" style={{ flex: 1 }} value={modelPath} onChange={(e) => setModelPath(e.target.value)} placeholder="D:\models\ggml-small.bin" />
                  <button type="button" className="btn btn-sm btn-soft" onClick={() => void pickAsrFile("model")}>{ui("浏览…", "Browse…")}</button>
                </div>
              </label>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void saveAsrConfig()}>{ui("保存离线配置", "Save config")}</button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setCliPath(""); setModelPath(""); }}>{ui("清空", "Clear")}</button>
            </div>
            {asrMsg && <p role="status" className="muted" style={{ marginTop: 6 }}>{asrMsg}</p>}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-h">
          <h2><Icon name="book" size={20} />{editingId ? ui("编辑日记", "Edit entry") : ui("写日记", "New journal entry")}</h2>
          {editingId && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setEditingId(null); setTitle(""); setContent(""); setDay(todayStr()); }}>
              {ui("取消编辑", "Cancel edit")}
            </button>
          )}
        </div>
        <div className="journal-editor">
          <div className="journal-editor-row">
            <input className="input" type="date" aria-label={ui("日记日期", "Journal date")} value={day} onChange={(e) => setDay(e.target.value)} style={{ width: 160 }} />
            <input className="input" aria-label={ui("日记标题", "Journal title")} placeholder={ui("标题（可选）", "Title (optional)")} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: 1 }} />
          </div>
          <textarea
            className="textarea"
            aria-label={ui("日记正文", "Journal body")}
            rows={4}
            maxLength={50000}
            placeholder={ui("记录今天的想法、总结或语音转写整理…", "Write your thoughts, notes, or transcripts…")}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void handleSaveText()}>
              {editingId ? ui("保存修改", "Save changes") : ui("保存日记", "Save entry")}
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-h">
          <h2><Icon name="search" size={20} />{ui(`日记记录 (${filtered.length})`, `Journal entries (${filtered.length})`)}</h2>
          <div className="journal-filters">
            <input className="input" aria-label={ui("搜索日记", "Search journal")} placeholder={ui("搜索标题或正文…", "Search entries…")} value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: 180 }} />
            <select className="select" aria-label={ui("筛选日记类型", "Filter by type")} value={kindFilter} onChange={(e) => setKindFilter(e.target.value as "" | JournalKind)}>
              <option value="">{ui("全部类型", "All types")}</option>
              <option value="text">{KIND_LABELS.text}</option>
              <option value="reply">{KIND_LABELS.reply}</option>
              <option value="audio">{KIND_LABELS.audio}</option>
            </select>
            <input className="input" type="date" aria-label={ui("按日期筛选日记", "Filter by date")} value={dayFilter} onChange={(e) => setDayFilter(e.target.value)} style={{ width: 150 }} />
            {(query || kindFilter || dayFilter) && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setQuery(""); setKindFilter(""); setDayFilter(""); }}>
                {ui("重置", "Reset")}
              </button>
            )}
          </div>
        </div>

        {!filtered.length ? (
          <Empty icon="book" text={ui("暂无匹配的日记记录；可手写日记、录音保存，或在助手回复下点「存为日记」", "No journal entries yet.")} />
        ) : (
          <div className="journal-list">
            {filtered.map((entry) => {
              const isPlaying = playingId === entry.id;
              const isTranscribing = transcribingId === entry.id;
              const locked = busyId === entry.id || isTranscribing;
              return (
                <article className="journal-item" key={entry.id}>
                  <div className="journal-item-head">
                    <div>
                      <strong>{entry.title}</strong>
                      <div className="item-sub">
                        <Tag cls="tag-soft">{KIND_LABELS[entry.kind]}</Tag>
                        <span>{entry.day}</span>
                        <span>{new Date(entry.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</span>
                        {entry.audioDurationMs != null && <span>{formatJournalDuration(entry.audioDurationMs)}</span>}
                      </div>
                    </div>
                    <div className="journal-item-actions">
                      {entry.audioId && (
                        <>
                          <button type="button" className="btn btn-sm btn-soft" disabled={locked} onClick={() => void togglePlay(entry)}>
                            <Icon name={isPlaying ? "pause" : "play"} size={14} />
                            {isPlaying ? ui("停止", "Stop") : ui("回放", "Play")}
                          </button>
                          <button type="button" className="btn btn-sm btn-soft" disabled={locked || !!transcribingId} onClick={() => void handleOfflineTranscribe(entry)}>
                            {isTranscribing ? ui("离线转写中…", "Transcribing…") : ui("离线转写", "Offline transcribe")}
                          </button>
                          <button type="button" className="btn btn-sm btn-ghost" disabled={locked} onClick={() => void handleExportAudio(entry)}>
                            <Icon name="download" size={14} />{ui("导出音频", "Export WAV")}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={locked}
                        onClick={() => { setEditingId(entry.id); setDay(entry.day); setTitle(entry.title); setContent(entry.content); }}
                      >
                        {ui("编辑", "Edit")}
                      </button>
                      {removingId === entry.id ? (
                        <>
                          <button type="button" className="btn btn-sm btn-danger" disabled={locked} onClick={() => void handleDelete(entry)}>
                            {ui("确认删除", "Confirm")}
                          </button>
                          <button type="button" className="btn btn-sm btn-ghost" disabled={locked} onClick={() => setRemovingId(null)}>
                            {ui("取消", "Cancel")}
                          </button>
                        </>
                      ) : (
                        <button type="button" className="btn btn-sm btn-ghost" disabled={locked} onClick={() => setRemovingId(entry.id)}>
                          {ui("删除", "Delete")}
                        </button>
                      )}
                    </div>
                  </div>
                  {entry.content ? (
                    <div className="journal-item-body">{entry.content}</div>
                  ) : (
                    <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
                      {ui("（暂无文字正文，可点击「离线转写」或「编辑」补充文字）", "(No text yet — transcribe offline or edit)")}
                    </p>
                  )}
                  {entry.transcriptNote && (
                    <div className="journal-transcript-note" role="status">
                      <Tag cls={entry.transcriptStatus === "done" ? "tag-income" : "tag-soft"}>
                        {entry.transcriptStatus === "done"
                          ? ui("已离线转写", "Transcribed")
                          : entry.transcriptStatus === "unavailable"
                            ? ui("无离线模型", "No offline model")
                            : ui("转写提示", "Status")}
                      </Tag>
                      <span>{entry.transcriptNote}</span>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {leaveDialog && (
        <JournalDialog
          title={leaveTitle}
          description={leaveDescription}
          onDismiss={stayOnPage}
          busy={leaveBusy}
        >
          <div className="journal-leave-actions">
            {leaveDialog.kind === "recording" && (
              <>
                <button type="button" className="btn btn-primary" disabled={leaveBusy} onClick={handleRecordingStopAndSaveLeave}>
                  {ui("停止并保存后离开", "Stop, save, then leave")}
                </button>
                <button type="button" className="btn btn-danger" disabled={leaveBusy} onClick={handleRecordingDiscardLeave}>
                  {ui("放弃并离开", "Discard and leave")}
                </button>
                <button type="button" className="btn btn-ghost" disabled={leaveBusy} onClick={stayOnPage}>
                  {ui("留在页面", "Stay on page")}
                </button>
              </>
            )}
            {leaveDialog.kind === "saving" && (
              <>
                <button type="button" className="btn btn-primary" disabled={leaveBusy} onClick={stayOnPage}>
                  {ui("留在页面", "Stay on page")}
                </button>
                <button type="button" className="btn btn-soft" disabled={leaveBusy} onClick={handleSavingLeave}>
                  {ui("离开（保存将在后台继续，失败会保留草稿）", "Leave (saving continues in the background; the draft is kept if it fails)")}
                </button>
              </>
            )}
            {leaveDialog.kind === "draft" && (
              <>
                <button type="button" className="btn btn-primary" disabled={leaveBusy || retained.saving} onClick={handleDraftRetrySaveLeave}>
                  {ui("重试保存并离开", "Retry save and leave")}
                </button>
                <button type="button" className="btn btn-soft" disabled={leaveBusy || retained.saving} onClick={handleDraftTemporaryLeave}>
                  {ui("暂时离开（保留草稿）", "Leave for now (keep draft)")}
                </button>
                <button type="button" className="btn btn-danger" disabled={leaveBusy || retained.saving} onClick={() => void handleDraftDiscardLeave()}>
                  {ui("放弃并离开", "Discard and leave")}
                </button>
                <button type="button" className="btn btn-ghost" disabled={leaveBusy} onClick={stayOnPage}>
                  {ui("留在页面", "Stay on page")}
                </button>
              </>
            )}
          </div>
        </JournalDialog>
      )}
      {discardConfirmOpen && pendingDraft && (
        <JournalDialog
          title={ui("放弃未保存的录音草稿", "Discard unsaved recording draft")}
          description={ui(
            "放弃后这条录音草稿将从内存中删除；如果落盘音频不再被其他日记或会话引用，也会一并清理。此操作不可恢复。",
            "The draft will be removed from memory. If the stored audio is not referenced by any other journal entry or session, it will be deleted too. This cannot be undone.",
          )}
          onDismiss={() => setDiscardConfirmOpen(false)}
        >
          <div className="journal-leave-actions">
            <button type="button" className="btn btn-danger" onClick={() => void confirmDiscardPendingDraft()}>
              {ui("确认放弃草稿", "Discard draft")}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setDiscardConfirmOpen(false)}>
              {ui("取消", "Cancel")}
            </button>
          </div>
        </JournalDialog>
      )}
    </section>
  );
}
