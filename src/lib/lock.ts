// 启动锁（口令门）：本地口令，非加密；密码存 SHA-256 哈希，默认关闭
export interface LockConfig {
  enabled: boolean;
  hash: string;
}

const KEY = "wb_lock";

export function getLockConfig(): LockConfig {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const o = JSON.parse(raw);
      if (o && typeof o.hash === "string") return { enabled: !!o.enabled, hash: o.hash };
    }
  } catch { /* ignore */ }
  return { enabled: false, hash: "" };
}

export function saveLockConfig(cfg: LockConfig): void {
  localStorage.setItem(KEY, JSON.stringify(cfg));
}

export function clearLockConfig(): void {
  localStorage.removeItem(KEY);
}

export async function hashPassword(pw: string): Promise<string> {
  const data = new TextEncoder().encode(pw);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
