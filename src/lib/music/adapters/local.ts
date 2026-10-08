import { MusicError } from "../errors";
import type { MusicSourceAdapter } from "../types";
export const local: MusicSourceAdapter = {
  id: "local",
  capabilities: { search: "unsupported", playback: "supported", lyrics: "unsupported", account: "unsupported", playlists: "unsupported" },
  async search() { throw new MusicError("unsupported", "持久化本地曲库将在下一阶段接入"); },
  async resolvePlayback(track) {
    if (track.ref.source !== "local" || !track.sessionUrl) throw new MusicError("file_missing", "本地文件不可用，请重新选择");
    return { requestedRef: track.ref, resolvedTrack: track, url: track.sessionUrl };
  },
  async lyrics() { return { status: "unsupported", lrc: "" }; },
  async accountStatus() { return { status: "unsupported" }; },
  async saveAccount() { throw new MusicError("unsupported", "本地曲库不需要账号"); },
  async clearAccount() { throw new MusicError("unsupported", "本地曲库不需要账号"); },
};
