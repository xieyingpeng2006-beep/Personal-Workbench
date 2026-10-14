import type { Song, SourceId, Track } from "./types";
import { MusicError } from "./errors";

export function sourceId(source: string): SourceId {
  if (source === "netease" || source === "kugou" || source === "qqmusic" || source === "local" || source === "lx") return source;
  throw new MusicError("unsupported", "未知音源");
}
export function fromSong(song: Song & { duration_ms?: number }): Track {
  const source = sourceId(song.source);
  const duration = song.durationMs ?? song.duration_ms ?? 0;
  return {
    lx: song.lx,
    ref: source === "local" ? { source, libraryTrackId: song.id } : { source, sourceTrackId: song.id },
    title: song.name, artists: song.artist ? song.artist.split("/").map(x => x.trim()).filter(Boolean) : [],
    album: song.album, coverUrl: song.pic, durationMs: duration > 0 ? duration : null,
    access: song.fee === 1 ? "account_required" : "unknown", fee: song.fee, sessionUrl: song.localUrl,
  };
}
export function toSong(track: Track): Song {
  return { lx:track.lx, source: track.ref.source, id: track.ref.source === "local" ? track.ref.libraryTrackId : track.ref.sourceTrackId,
    name: track.title, artist: track.artists.join("/"), album: track.album ?? "", pic: track.coverUrl ?? "",
    durationMs: track.durationMs ?? 0, fee: track.fee, localUrl: track.sessionUrl };
}
export const trackKey = (track: Track) => JSON.stringify([track.ref, track.sessionUrl ?? ""]);
