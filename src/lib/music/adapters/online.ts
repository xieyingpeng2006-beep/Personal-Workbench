import { invoke } from "@tauri-apps/api/core";
import { fromSong } from "../bridge";
import { musicInvoke } from "../context";
import { MusicError, musicError } from "../errors";
import type { MusicSourceAdapter, Song, SourceId, TrackRef } from "../types";

export function onlineAdapter(id: Exclude<SourceId, "local">): MusicSourceAdapter {
  const remoteId = (ref: TrackRef) => {
    if (ref.source === "local" || ref.source !== id) throw new MusicError("unsupported", "歌曲与音源不匹配");
    return ref.sourceTrackId;
  };
  return {
    id,
    capabilities: { search: "supported", playback: id === "netease" ? "supported" : "best_effort",
      lyrics: id === "netease" ? "supported" : "unsupported", account: "supported",
      playlists: id === "netease" ? "supported" : "unsupported" },
    async search(keyword, ctx) {
      const items = await musicInvoke<Song[]>(ctx, "music_search", { source: id, keyword });
      return { items: items.map(fromSong) };
    },
    async resolvePlayback(track, ctx) {
      const url = await musicInvoke<string>(ctx, "music_play_url", { source: id, id: remoteId(track.ref) });
      if (!url) throw new MusicError("unavailable", "音源未返回播放地址");
      return { requestedRef: track.ref, resolvedTrack: track, url };
    },
    async lyrics(ref, ctx) {
      if (id !== "netease") return { status: "unsupported", lrc: "" };
      const lrc = await musicInvoke<string>(ctx, "music_lyric", { source: id, id: remoteId(ref) });
      return lrc ? { status: "available", lrc } : { status: "none", lrc: "" };
    },
    async accountStatus() {
      try { return { status: await invoke<boolean>("has_music_cookie", { platform: id }) ? "configured" : "unconfigured" }; }
      catch (error) { throw musicError(error, "storage"); }
    },
    async saveAccount(cookie) {
      try { await invoke("set_music_cookie", { platform: id, cookie }); }
      catch (error) { throw musicError(error, "storage"); }
    },
    playlists: id === "netease" ? {
      async list(ctx) {
        const rows = await musicInvoke<Array<{ id: number | string; name: string; trackCount: number }>>(ctx, "music_my_playlists", {});
        return rows.map(row => ({ ...row, id: String(row.id) }));
      },
      async tracks(pid, ctx) {
        return (await musicInvoke<Song[]>(ctx, "music_playlist_songs", { pid })).map(fromSong);
      },
    } : undefined,
  };
}
