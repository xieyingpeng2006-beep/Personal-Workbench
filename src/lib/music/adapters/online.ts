import { invoke } from "@tauri-apps/api/core";
import { fromSong } from "../bridge";
import { assertCurrent, musicInvoke } from "../context";
import { MusicError, musicError, NETEASE_UNAVAILABLE_MESSAGE } from "../errors";
import type { AccountStatus, MusicSourceAdapter, Song, SourceId, TrackRef } from "../types";

export function onlineAdapter(id: Exclude<SourceId, "local">): MusicSourceAdapter {
  const saveAccount = async (cookie: string) => {
    try { await invoke("set_music_cookie", { platform: id, cookie: cookie.trim() }); }
    catch (error) { throw musicError(error, "storage"); }
  };
  const remoteId = (ref: TrackRef) => {
    if (ref.source === "local" || ref.source !== id) throw new MusicError("unsupported", "歌曲与音源不匹配");
    return ref.sourceTrackId;
  };
  return {
    id,
    capabilities: { search: "supported", playback: id === "netease" ? "supported" : "best_effort",
      lyrics: "supported", account: "supported",
      playlists: id !== "kugou" ? "supported" : "unsupported" },
    async search(keyword, ctx) {
      const items = await musicInvoke<Song[]>(ctx, "music_search", { source: id, keyword });
      if (items.some(song => song.source !== id)) throw new MusicError("invalid_response", "搜索结果与音源不匹配");
      return { items: items.map(fromSong) };
    },
    async resolvePlayback(track, ctx) {
      const mediaSessionId = crypto.randomUUID();
      let released = false;
      const release = () => {
        if (released) return;
        released = true; ctx.signal.removeEventListener("abort", release);
        void invoke("music_release_session", { sessionId: mediaSessionId }).catch(() => { /* backend has a bounded lease lifetime */ });
      };
      ctx.signal.addEventListener("abort", release, { once: true });
      try {
        const result = await musicInvoke<string | { audio_url_present: boolean; url: string | null }>(ctx, "music_play_url", { source: id, id: remoteId(track.ref), mediaSessionId });
        if (typeof result === "object" && result?.audio_url_present === false) throw new MusicError("unavailable", id === "netease" ? NETEASE_UNAVAILABLE_MESSAGE : id === "qqmusic" ? "QQ音乐当前未提供完整可播放地址，请在官方平台查看歌曲权限" : "酷狗当前未提供可播放地址，请在官方平台查看歌曲权限或稍后重试");
        const url = typeof result === "string" ? result : result?.url;
        if (typeof url !== "string" || !url.trim()) throw new MusicError("unavailable", "音源未返回播放地址");
        assertCurrent(ctx);
        // A completed resource belongs to the player, no longer to the resolver request.
        ctx.signal.removeEventListener("abort", release);
        const proxied = /^http:\/\/127\.0\.0\.1:\d+\/media\//.test(url);
        return { requestedRef: track.ref, resolvedTrack: track, url, release: proxied ? release : undefined,
          suspend: proxied ? () => invoke<void>("music_suspend_session", { sessionId: mediaSessionId }).catch(() => {}) : undefined };
      } catch (error) { release(); throw error; }
    },
    async lyrics(ref, ctx) {
      const lrc = await musicInvoke<string>(ctx, "music_lyric", { source: id, id: remoteId(ref) });
      return lrc ? { status: "available", lrc } : { status: "none", lrc: "" };
    },
    async accountStatus(ctx) {
      if (ctx) assertCurrent(ctx);
      try {
        const value = await invoke<AccountStatus>("music_account_status", { platform: id });
        if (ctx) assertCurrent(ctx);
        if (!value || !["unconfigured", "unverified", "verifying", "verified"].includes(value.status)) throw new MusicError("invalid_response", "账号状态格式异常");
        return value;
      } catch (error) {
        if (ctx) assertCurrent(ctx);
        throw musicError(error, "storage");
      }
    },
    saveAccount,
    clearAccount: () => saveAccount(""),
    playlists: id !== "kugou" ? {
      async list(ctx) {
        const rows = await musicInvoke<Array<{ id: number | string; name: string; trackCount: number; coverImgUrl?: string }>>(ctx, id === "qqmusic" ? "qqmusic_my_playlists" : "music_my_playlists", {});
        return rows.map(row => ({ ...row, ...(id === "qqmusic" ? {source: id} : {}), id: String(row.id) }));
      },
      async tracks(pid, ctx) {
        if (id === "qqmusic") return (await musicInvoke<{songs:Song[]}>(ctx, "qqmusic_get_playlist_detail", {pid})).songs.map(fromSong);
        return (await musicInvoke<Song[]>(ctx, "music_playlist_songs", { pid })).map(fromSong);
      },
    } : undefined,
  };
}
