export const NETEASE_UNAVAILABLE_MESSAGE = "获取播放地址失败，网易云未提供可用音频。";
import { RequestCancelled } from "../requests";
export type MusicErrorKind = "unsupported" | "unavailable" | "timeout" | "auth_required" | "cancelled"
  | "network" | "service" | "invalid_response" | "file_missing" | "permission" | "storage" | "upstream_rejected"
  | "vip_required" | "copyright_restricted" | "signature_invalid";
const publicCodes: Record<string, MusicErrorKind> = { NOT_LOGGED_IN:"auth_required", VIP_REQUIRED:"vip_required",
  COPYRIGHT_RESTRICTED:"copyright_restricted", NETWORK_TIMEOUT:"timeout", SIGNATURE_INVALID:"signature_invalid",
  UPSTREAM_REJECTED:"upstream_rejected", UNAVAILABLE:"unavailable", NETWORK_ERROR:"network", SERVICE_ERROR:"service",
  INVALID_RESPONSE:"invalid_response", PERMISSION_DENIED:"permission", STORAGE_ERROR:"storage", UNSUPPORTED_CAPABILITY:"unsupported" };
export class MusicError extends Error {
  constructor(public readonly kind: MusicErrorKind, message: string) { super(message); this.name = "MusicError"; }
  get code() { return Object.entries(publicCodes).find(([, kind]) => kind === this.kind)?.[0] ?? this.kind.toUpperCase(); }
  override toString() { return this.message; }
}
export function playbackErrorMessage(error: unknown, source = "netease"): string {
  if (error instanceof MusicError) {
    if (error.kind === "copyright_restricted") return "暂无版权";
    if (error.kind === "vip_required") return "该歌曲需要相应的会员或购买权限";
    if (["unavailable", "invalid_response"].includes(error.kind)) return source === "netease" ? NETEASE_UNAVAILABLE_MESSAGE : error.message;
    if (["auth_required", "permission"].includes(error.kind)) return error.message;
  }
  return "获取播放地址失败：" + String(error);
}
export function musicError(error: unknown, fallback: MusicErrorKind = "network"): Error {
  if (error instanceof RequestCancelled || error instanceof MusicError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/^\[(cancelled|CANCELLED)\]/.test(message)) return new RequestCancelled();
  const code = /^\[([A-Z_]+)\]\s*(.*)$/s.exec(message);
  if (code && publicCodes[code[1]]) return new MusicError(publicCodes[code[1]], code[2]);
  // Tagged String errors preserve existing IPC Result<T, String> compatibility.
  const tagged = /^\[(unsupported|unavailable|timeout|auth_required|network|service|invalid_response|file_missing|permission|storage|upstream_rejected)\]\s*(.*)$/s.exec(message);
  if (tagged) return new MusicError(tagged[1] as MusicErrorKind, tagged[2]);
  const kind = fallback === "storage" ? "storage" : /VIP|cookie|登录|账号.*过期/i.test(message) ? "auth_required"
    : /超时|timeout/i.test(message) ? "timeout" : fallback;
  return new MusicError(kind, message);
}
