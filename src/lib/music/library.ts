import { invoke } from "@tauri-apps/api/core";
import { MusicError, musicError } from "./errors";
import type { Track } from "./types";

export interface LibraryTrack {
  id: string; canonical_path: string; title: string; artists: string[];
  album: string | null; duration_ms: number | null;
  availability: "available" | "missing" | "unreadable"; lyric_path: string | null;
  added_at?: number;
  cover_key?: string | null; cover_source?: "none" | "embedded" | "sidecar" | "manual"; cover_edited?: boolean;
}
export interface LibraryRoot {
  id: string; canonical_path: string; recursive: boolean; last_scan_at: number | null; track_count: number;
}
export interface LibrarySnapshot { roots: LibraryRoot[]; tracks: LibraryTrack[] }
export interface ImportProgress { request_id: string; phase: "scanning" | "metadata" | "merging"; completed: number; total: number }
export interface ImportResult {
  root_id: string; track_count: number; persisted: true;
  added_count: number; updated_count: number; duplicate_count: number;
  cover_warning_count?: number;
  deduplicated_count?: number;
  remapped_ids?: Record<string,string>;
  warnings?: string[];
  skipped_count?: number;
}

export const libraryInvoke = <T>(command: string, args: Record<string, unknown> = {}) =>
  invoke<T>(command, args).catch(error => { throw musicError(error, "storage"); });
export function libraryTrack(track: LibraryTrack): Track {
  return {
    ref: { source: "local", libraryTrackId: track.id }, title: track.title, artists: track.artists,
    album: track.album ?? undefined, durationMs: track.duration_ms,
    access: track.availability === "available" ? "public" : "unavailable",
  };
}
export async function listLibrary(verifyIds?: string[]): Promise<LibrarySnapshot> {
  const snapshot = await libraryInvoke<LibrarySnapshot>("library_list", verifyIds ? { verifyIds } : {});
  if (!snapshot || !Array.isArray(snapshot.roots) || !Array.isArray(snapshot.tracks)) {
    throw new MusicError("invalid_response", "曲库返回了无效的列表");
  }
  return snapshot;
}
