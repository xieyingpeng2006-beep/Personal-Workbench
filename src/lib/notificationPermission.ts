import { isPermissionGranted, requestPermission } from "@tauri-apps/plugin-notification";

const TASK_NOTIFY_BACKOFF_KEY = "wb_schedule_notify_permission_backoff_v1";
const TASK_NOTIFY_BACKOFF_MS = 30 * 60 * 1000;
let taskPermissionPrompt: Promise<boolean> | null = null;

/** 统一的系统通知权限检查与 30 分钟拒绝退避（并发请求共享同一 Promise）。 */
export async function ensureSharedNotificationPermission(): Promise<boolean> {
  if (await isPermissionGranted()) return true;
  let deniedAt = 0;
  try {
    const raw = Number(localStorage.getItem(TASK_NOTIFY_BACKOFF_KEY) ?? "");
    deniedAt = Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch { /* ignore */ }
  const nowMs = Date.now();
  if (deniedAt > 0 && nowMs - deniedAt < TASK_NOTIFY_BACKOFF_MS) return false;
  if (!taskPermissionPrompt) {
    taskPermissionPrompt = Promise.resolve()
      .then(() => requestPermission())
      .then((res) => {
        const ok = res === "granted";
        if (!ok) {
          try { localStorage.setItem(TASK_NOTIFY_BACKOFF_KEY, String(nowMs)); } catch { /* ignore */ }
        }
        return ok;
      })
      .catch(() => {
        try { localStorage.setItem(TASK_NOTIFY_BACKOFF_KEY, String(nowMs)); } catch { /* ignore */ }
        return false;
      })
      .finally(() => { taskPermissionPrompt = null; });
  }
  return taskPermissionPrompt;
}
