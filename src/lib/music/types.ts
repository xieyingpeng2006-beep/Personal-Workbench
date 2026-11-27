import type { RequestScope } from "../requests";

export type SourceId = "netease" | "kugou" | "qqmusic" | "local";
export const musicSourceLabels: Record<SourceId, string> = { netease: "网易云音乐", kugou: "酷狗音乐", qqmusic: "QQ音乐", local: "本地" };
export type TrackRef = { source: "netease" | "kugou" | "qqmusic"; sourceTrackId: string }
  | { source: "local"; libraryTrackId: string };
export interface Song {
  source: string; id: string; name: string; artist: string; album: string;
  pic: string; durationMs: number; fee?: number; localUrl?: string;
}
export interface Track {
  ref: TrackRef; title: string; artists: string[]; album?: string;
  durationMs: number | null; coverUrl?: string;
  access: "unknown" | "public" | "account_required" | "unavailable";
  fee?: number;
  /** Compatibility for session-only files until persistent library implementation. */
  sessionUrl?: string;
}
export interface PlaybackResource {
  requestedRef: TrackRef; resolvedTrack: Track; url: string; expiresAt?: number; notice?: string;
  release?: () => void;
  suspend?: () => Promise<void>;
}
export interface SearchPage { items: Track[]; nextCursor?: string }
export interface NeteaseArtist {
  id: string; name: string; avatar: string; brief: string; fans: number | null; songCount: number | null;
  albumCount?: number | null; verified?: boolean;
}
export type LyricResult = ({ status: "available"; lrc: string } | { status: "none" | "unsupported"; lrc: "" })
  & { notice?: string; retryAt?: number };
export interface AccountStatus {
  membership?: "regular" | "vip" | "svip" | null;
  status: "unconfigured" | "configured" | "verifying" | "unverified" | "verified" | "expired" | "unsupported";
  configured?: boolean; platform?: SourceId; revision?: string; checked_at?: number | null; failure_code?: string | null;
}
export type Capability = "supported" | "best_effort" | "unsupported";
export interface RequestContext { operationId: string; signal: AbortSignal; scope: RequestScope }
export interface Playlist { source?: "netease" | "kugou" | "qqmusic"; creator?: string; playCount?: number | null; id: string; name: string; trackCount: number; coverImgUrl?: string }
export interface NeteasePlaylistDetail extends Playlist {
  creator: string; playCount: number | null; songs: Song[]; complete?: boolean; notice?: string;
}
export interface MusicSourceAdapter {
  id: SourceId;
  capabilities: Record<"search" | "playback" | "lyrics" | "account" | "playlists", Capability>;
  search(query: string, ctx: RequestContext): Promise<SearchPage>;
  /** Track supplies display metadata; its ref is the source identity. */
  resolvePlayback(track: Track, ctx: RequestContext): Promise<PlaybackResource>;
  lyrics(ref: TrackRef, ctx: RequestContext): Promise<LyricResult>;
  /** Reads may be discarded; credential writes are commits and cannot be cancelled. */
  accountStatus(ctx?: RequestContext): Promise<AccountStatus>;
  saveAccount(cookie: string): Promise<void>;
  clearAccount(): Promise<void>;
  playlists?: {
    list(ctx: RequestContext): Promise<Playlist[]>;
    tracks(id: string, ctx: RequestContext): Promise<Track[]>;
  };
}
