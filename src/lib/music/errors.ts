import { RequestCancelled } from "../requests";
export type MusicErrorKind = "unsupported" | "unavailable" | "timeout" | "auth_required" | "cancelled"
  | "network" | "service" | "invalid_response" | "file_missing" | "permission" | "storage" | "upstream_rejected";
export class MusicError extends Error {
  constructor(public readonly kind: MusicErrorKind, message: string) { super(message); this.name = "MusicError"; }
  override toString() { return this.message; }
}
export function musicError(error: unknown, fallback: MusicErrorKind = "network"): Error {
  if (error instanceof RequestCancelled || error instanceof MusicError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/^\[cancelled\]/.test(message)) return new RequestCancelled();
  // Tagged String errors preserve existing IPC Result<T, String> compatibility.
  const tagged = /^\[(unsupported|unavailable|timeout|auth_required|network|service|invalid_response|file_missing|permission|storage|upstream_rejected)\]\s*(.*)$/s.exec(message);
  if (tagged) return new MusicError(tagged[1] as MusicErrorKind, tagged[2]);
  const kind = fallback === "storage" ? "storage" : /VIP|cookie|登录|账号.*过期/i.test(message) ? "auth_required"
    : /超时|timeout/i.test(message) ? "timeout" : fallback;
  return new MusicError(kind, message);
}
