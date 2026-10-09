import { invoke } from "@tauri-apps/api/core";
import { assertCurrent, musicInvoke } from "./context";
import type { RequestContext, Track, TrackRef } from "./types";

export interface LyricBinding { kind: "manual_search" | "imported_lrc"; lrc: string; selected_source: "netease" | null; selected_id: string | null }
export interface StoredLyrics { binding: LyricBinding | null; cache: { lrc: string; expires_at: number } | null; generation: number }
export const lyricTarget = (ref: TrackRef) => ({ source: ref.source, id: ref.source === "local" ? ref.libraryTrackId : ref.sourceTrackId });
export const lyricMetadata = (track: Track) => JSON.stringify([track.title, track.artists, track.durationMs]);
const RESET = "wb_lyric_cache_reset_pending";
export class LyricStore {
  private reset: Promise<void> | null = null;
  private pendingReset = false;
  constructor() { try { this.pendingReset = localStorage.getItem(RESET) === "1"; } catch { /* memory barrier still applies */ } }
  invalidate() {
    this.pendingReset = true;
    try { localStorage.setItem(RESET, "1"); } catch { /* account save must remain successful */ }
    return this.ensureReset();
  }
  private ensureReset(): Promise<void> {
    if (this.reset) return this.reset;
    if (!this.pendingReset) return Promise.resolve();
    const task = invoke<void>("lyric_cache_clear").then(() => {
      this.pendingReset = false;
      try { localStorage.removeItem(RESET); } catch { /* conservative retry on next launch */ }
    });
    this.reset = task;
    void task.then(() => { if (this.reset === task) this.reset = null; }, () => { if (this.reset === task) this.reset = null; });
    return task;
  }
  async read(track: Track, key: string, ctx: RequestContext): Promise<StoredLyrics> {
    await this.ensureReset(); assertCurrent(ctx);
    return musicInvoke(ctx, "lyric_state", { target: lyricTarget(track.ref), cacheKey: key, metadataKey: lyricMetadata(track) });
  }
  async put(track: Track, key: string, matched: TrackRef, lrc: string, generation: number, ctx: RequestContext, expires = Date.now() + 7 * 86400000) {
    await this.ensureReset(); assertCurrent(ctx);
    // Writes are actual commits, not falsely cancellable requests. The server
    // generation prevents a late old-account result from repopulating the cache.
    const saved = await invoke<boolean>("lyric_cache_put", { row: { target: lyricTarget(track.ref), cache_key: key,
      metadata_key: lyricMetadata(track), matched: lyricTarget(matched), lrc, generation, expires_at: expires } });
    assertCurrent(ctx); return saved;
  }
  bind(ref: TrackRef, binding: LyricBinding | null) { return invoke<void>("lyric_bind", { target: lyricTarget(ref), binding }); }
  pick() { return invoke<string | null>("lyric_pick_lrc"); }
}
export const lyricStore = new LyricStore();
