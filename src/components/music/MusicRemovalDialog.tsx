import { LibraryDialog } from "./LibraryDialog";
import { TrackArtwork } from "./TrackArtwork";
import { MusicSourceIcon } from "./MusicPlatformIcon";
import { fmtTime } from "../../lib/player";
import { musicSourceLabels, type Song, type SourceId } from "../../lib/music/types";

export function MusicRemovalDialog({
  title,
  songs,
  impact,
  playlistName,
  affectedPlaylists = 0,
  busy = false,
  error = "",
  confirmLabel = "确认移除",
  onConfirm,
  onClose,
}: {
  title: string;
  songs: Song[];
  impact: string;
  playlistName?: string;
  affectedPlaylists?: number;
  busy?: boolean;
  error?: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}) {
  const sourceLabel = (source: string) =>
    source === "local" ? "本地" : (musicSourceLabels[source as SourceId] ?? source);

  return (
    <LibraryDialog title={title} locked={busy} onClose={onClose}>
      <div className="music-removal-details">
        {playlistName && <p className="music-removal-meta">所属歌单 · {playlistName}</p>}
        {songs.length === 1 ? (
          <div className="music-removal-single">
            <TrackArtwork song={songs[0]} />
            <div className="music-removal-info">
              <strong>{songs[0].name}</strong>
              <span>{songs[0].artist || "未知歌手"}{songs[0].album ? ` · ${songs[0].album}` : ""}</span>
              <span className="music-removal-source">
                <MusicSourceIcon source={songs[0].source as SourceId} />
                {sourceLabel(songs[0].source)}
                {songs[0].durationMs > 0 ? ` · ${fmtTime(songs[0].durationMs / 1000)}` : ""}
              </span>
            </div>
          </div>
        ) : (
          <div className="music-removal-batch">
            <strong>已选 {songs.length} 首歌曲</strong>
            <ul>
              {songs.slice(0, 5).map((song, index) => (
                <li key={`${song.source}:${song.id}:${index}`}>
                  {song.name} · {song.artist || "未知歌手"} · {sourceLabel(song.source)}
                </li>
              ))}
            </ul>
            {songs.length > 5 && <span className="music-removal-meta">等共 {songs.length} 首</span>}
          </div>
        )}
        <div className="music-removal-divider" />
        {affectedPlaylists > 0 && <p className="music-removal-impact">涉及 {affectedPlaylists} 个本地/综合歌单。</p>}
        <p className="music-removal-impact">{impact}</p>
        {error && <p role="alert" className="mp-error">{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-soft" type="button" disabled={busy} onClick={onClose}>取消</button>
        <button className="btn btn-danger" type="button" disabled={busy || !songs.length} onClick={() => void onConfirm()}>
          {busy ? "移除中…" : confirmLabel}
        </button>
      </div>
    </LibraryDialog>
  );
}
