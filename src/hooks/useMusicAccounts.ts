import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { musicService } from "../lib/music/service";
import { RequestCancelled } from "../lib/requests";
import type { AccountStatus } from "../lib/music/types";

export type AccountPlatform = "netease" | "kugou" | "qqmusic";
const platforms: AccountPlatform[] = ["netease", "kugou", "qqmusic"];
export const ACCOUNT_UNVERIFIED_MESSAGE = "账号已保存，但暂无法在线验证（可能受网络或风控影响）";
export const ACCOUNT_LOGIN_REQUIRED_MESSAGE = "登录凭证无效或已过期，请打开官方登录窗口重新登录";
export const accountNeedsLogin = (status?: AccountStatus) => status?.status !== "verified" && status?.status !== "verifying" && status?.failure_code === "NOT_LOGGED_IN";
export function useMusicAccounts(open: boolean, toast?: (message: string) => void) {
  const [statuses, setStatuses] = useState<Record<AccountPlatform, AccountStatus>>({ netease: { status: "unconfigured" }, kugou: { status: "unconfigured" }, qqmusic: { status: "unconfigured" } });
  const [busy, setBusy] = useState<AccountPlatform | null>(null);
  const [error, setError] = useState("");
  const mounted = useRef(false), activeCommit = useRef(false);
  const epochs = useRef({ netease: 0, kugou: 0, qqmusic: 0 });
  const reads = useRef({ netease: 0, kugou: 0, qqmusic: 0 });
  const notices = useRef(new Set<AccountPlatform>());
  const toastRef = useRef(toast); toastRef.current = toast;
  const refresh = async (platform: AccountPlatform) => {
    const epoch = epochs.current[platform];
    const read = ++reads.current[platform];
    try {
      const value = await musicService.accountStatus(platform);
      if (!mounted.current || epochs.current[platform] !== epoch || reads.current[platform] !== read) return;
      setStatuses(values => ({ ...values, [platform]: value }));
      if (notices.current.has(platform) && value.status !== "verifying") {
        notices.current.delete(platform);
        toastRef.current?.(value.status === "verified" ? "账号在线验证通过" : accountNeedsLogin(value) ? ACCOUNT_LOGIN_REQUIRED_MESSAGE : ACCOUNT_UNVERIFIED_MESSAGE);
      }
    } catch (failure) {
      if (!mounted.current || epoch !== epochs.current[platform] || reads.current[platform] !== read || failure instanceof RequestCancelled) return;
      if (notices.current.delete(platform)) toastRef.current?.(ACCOUNT_UNVERIFIED_MESSAGE);
      else setError("账号状态读取失败：" + String(failure));
    }
  };
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = musicService.onAccountChanged(platform => {
      if (platform === "local") return;
      epochs.current[platform]++; void refresh(platform);
    });
    return () => { mounted.current = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    let active = true, timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await Promise.all(platforms.map(platform => refresh(platform)));
      if (active) timer = setTimeout(() => { void poll(); }, open ? 750 : 60_000);
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [open]);
  const save = async (platform: AccountPlatform, cookie: string, clear = false): Promise<boolean> => {
    if (activeCommit.current) return false;
    activeCommit.current = true; setBusy(platform); setError("");
    // Invalidate outstanding status reads before committing, including failed saves.
    epochs.current[platform]++;
    try {
      if (clear) await musicService.clearAccount(platform);
      else await musicService.saveAccount(platform, cookie);
      epochs.current[platform]++;
      if (!mounted.current) return true;
      setStatuses(values => ({ ...values, [platform]: { status: clear ? "unconfigured" : "unverified", configured: !clear } }));
      if (clear) { notices.current.delete(platform); toastRef.current?.("账号已清除"); }
      else { notices.current.add(platform); toastRef.current?.("账号已保存，正在后台验证"); }
      void refresh(platform);
      return true;
    } catch (failure) {
      if (mounted.current) { const message = "账号保存失败：" + String(failure); setError(message); toastRef.current?.(message); }
      return false;
    } finally { activeCommit.current = false; if (mounted.current) setBusy(null); }
  };
  const verify = async (platform: AccountPlatform) => {
    epochs.current[platform]++; setError("");
    setStatuses(values => ({ ...values, [platform]: { ...values[platform], status: "verifying" } }));
    notices.current.add(platform);
    try { await invoke("music_verify_account", { platform }); await refresh(platform); }
    catch { if (mounted.current) { notices.current.delete(platform); setStatuses(values => ({ ...values, [platform]: { ...values[platform], status: "unverified" } })); toastRef.current?.(ACCOUNT_UNVERIFIED_MESSAGE); } }
  };
  return { statuses, busy, error, save, verify };
}
