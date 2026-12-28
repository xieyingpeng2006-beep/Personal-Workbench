import type { PlaylistItem } from "./playlists";
import { favoriteKey, loadPlayCounts } from "./favorites";
import { loadSortMode, sortMusicItems } from "./sort";

export function orderedPlaylist(rows: PlaylistItem[], id: string, mode = loadSortMode("playlist:" + id, "default"), counts = loadPlayCounts()) {
  return sortMusicItems(rows, mode, {
    title: row => row.song.name,
    artist: row => row.song.artist,
    durationMs: row => row.song.durationMs,
    playCount: row => counts[favoriteKey(row.song)] ?? 0,
    addedAt: row => row.added_at ?? 0,
  });
}
