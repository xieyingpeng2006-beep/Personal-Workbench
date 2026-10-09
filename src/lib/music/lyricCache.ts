import type { Track } from "./types";

const STORAGE_KEY = "wb_local_lyric_cache_v1";
const TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 64, MAX_TEXT = 128_000, MAX_TOTAL = 1_000_000;
interface Entry { key: string; lrc: string; expires: number }
export class LocalLyricCache {
  private entries = new Map<string, Entry>();
  constructor() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw || raw.length > MAX_TOTAL) return;
      const rows: unknown = JSON.parse(raw);
      if (!Array.isArray(rows) || rows.length > MAX_ENTRIES) return;
      for (const row of rows) {
        if (row && typeof row.key === "string" && row.key.length < 4096 && typeof row.lrc === "string"
          && row.lrc.trim() && row.lrc.length <= MAX_TEXT && Number.isFinite(row.expires)
          && row.expires > Date.now() && row.expires <= Date.now() + TTL) this.entries.set(row.key, row);
      }
    } catch { /* Disposable cache: malformed/quota-blocked storage never blocks music. */ }
  }
  key(track: Track) {
    return JSON.stringify([track.ref, track.title, track.artists, track.durationMs]);
  }
  get(key: string) {
    const entry = this.entries.get(key);
    if (!entry || entry.expires <= Date.now()) { this.entries.delete(key); return undefined; }
    return entry.lrc;
  }
  entry(key: string) { return this.get(key) ? this.entries.get(key) : undefined; }
  remove(key: string) {
    this.entries.delete(key);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...this.entries.values()])); } catch { /* retry migration next launch */ }
  }
  set(key: string, lrc: string) {
    if (key.length >= 4096 || !lrc.trim() || lrc.length > MAX_TEXT) return "skipped";
    this.entries.delete(key);
    this.entries.set(key, { key, lrc, expires: Date.now() + TTL });
    for (const [id, entry] of this.entries) if (entry.expires <= Date.now()) this.entries.delete(id);
    while (this.entries.size > MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value!);
    let text = JSON.stringify([...this.entries.values()]);
    while (text.length > MAX_TOTAL && this.entries.size) {
      this.entries.delete(this.entries.keys().next().value!); text = JSON.stringify([...this.entries.values()]);
    }
    try { localStorage.setItem(STORAGE_KEY, text); return "persisted"; }
    catch { return "memory"; /* Keep the in-memory cache if storage is full/disabled. */ }
  }
  clear() {
    this.entries.clear();
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* Cache cleanup cannot fail an account commit. */ }
  }
}
