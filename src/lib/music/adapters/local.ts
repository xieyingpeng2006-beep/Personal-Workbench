import { MusicError } from "../errors";
import { assertCurrent, musicInvoke } from "../context";
import { libraryTrack, type LibraryTrack } from "../library";
import type { MusicSourceAdapter } from "../types";
const sessionTracks = new Set<string>();
export const local: MusicSourceAdapter = {
  id: "local",
  capabilities: { search: "unsupported", playback: "supported", lyrics: "supported", account: "unsupported", playlists: "unsupported" },
  async search() { throw new MusicError("unsupported", "请在本地曲库中搜索已导入的曲目"); },
  async resolvePlayback(track, ctx) {
    if (track.ref.source !== "local") throw new MusicError("unsupported", "不是本地曲目");
    assertCurrent(ctx);
    if (track.sessionUrl) {
      sessionTracks.add(track.ref.libraryTrackId);
      return { requestedRef: track.ref, resolvedTrack: track, url: track.sessionUrl };
    }
    sessionTracks.delete(track.ref.libraryTrackId);
    const result = await musicInvoke<{ url: string; track: LibraryTrack }>(ctx, "library_resolve_playback", { trackId: track.ref.libraryTrackId });
    return { requestedRef: track.ref, resolvedTrack: libraryTrack(result.track), url: result.url };
  },
  async lyrics(ref, ctx) {
    assertCurrent(ctx);
    if (ref.source !== "local") throw new MusicError("unsupported", "不是本地曲目");
    if (sessionTracks.has(ref.libraryTrackId)) return { status: "none", lrc: "" };
    return musicInvoke(ctx, "library_lyric", { trackId: ref.libraryTrackId });
  },
  async accountStatus() { return { status: "unsupported" }; },
  async saveAccount() { throw new MusicError("unsupported", "本地曲库不需要账号"); },
  async clearAccount() { throw new MusicError("unsupported", "本地曲库不需要账号"); },
};
