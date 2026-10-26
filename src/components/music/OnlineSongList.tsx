import { memo, useCallback } from "react";
import { player, type Song } from "../../lib/player";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { TrackArtwork } from "./TrackArtwork";
import { requestAddToPlaylist } from "../../lib/music/playlists";
import { Icon } from "../../lib/icons";
import { neteaseArtworkUrl } from "../../lib/music/artwork";

function duration(ms: number) {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Shared search/artist rows follow the local library's 56px rows and theme tokens. */
export const OnlineSongList = memo(function OnlineSongList({ songs, label, onPlay, showToast, disabled = false }: {
  songs: Song[]; label: string; disabled?: boolean; onPlay?: (index: number) => void; showToast?: (text: string) => void;
}) {
  const current = usePlayerValue(() => player.song ? `${player.song.source}:${player.song.id}` : "");
  const play = useCallback((index: number) => { if (!disabled) { if (onPlay) onPlay(index); else void player.setQueue(songs, index); } }, [disabled, onPlay, songs]);
  return <div className="online-song-scroll" role="region" aria-label={label} tabIndex={0}>
    <table className="online-song-list">
      <thead><tr><th scope="col" className="online-number">#</th><th scope="col"><span className="online-artwork-heading">歌曲</span></th><th scope="col">歌手</th>
        <th scope="col">专辑</th><th scope="col">时长</th><th scope="col">操作</th></tr></thead>
      <tbody>{songs.map((song, index) => <OnlineSongRow key={`${song.source}:${song.id}:${index}`} song={song} index={index}
        selected={current === `${song.source}:${song.id}`} disabled={disabled} play={play} showToast={showToast} />)}</tbody>
    </table>
  </div>;
});

const OnlineSongRow = memo(function OnlineSongRow({ song, index, selected, disabled, play, showToast }: {
  song: Song; index: number; selected: boolean; disabled: boolean; play: (index: number) => void; showToast?: (text: string) => void;
}) {
  return <tr className={selected ? "is-current" : ""}
        aria-current={selected ? "true" : undefined} onDoubleClick={() => play(index)} onContextMenu={event => requestAddToPlaylist(event, song)}>
        <td className="online-number">{String(index + 1).padStart(2, "0")}</td>
        <td><button disabled={disabled} className="online-song-title" onClick={() => play(index)} aria-label={`播放 ${song.name}`}>
          <TrackArtwork song={{ ...song, pic: neteaseArtworkUrl(song.pic) }} /><span><strong title={song.name}>{song.name}</strong>{song.fee === 1 && <i className="mp-fee">VIP</i>}</span>
        </button></td>
        <td title={song.artist}>{song.artist || "未知歌手"}</td><td title={song.album}>{song.album || "未知专辑"}</td>
        <td className="online-duration">{duration(song.durationMs)}</td>
        <td><div className="online-actions"><button disabled={disabled} onClick={() => play(index)} aria-label={`立即播放 ${song.name}`} title="播放"><Icon name="play" size={15} /></button>
          <button disabled={disabled} onClick={() => { player.addToQueue(song); showToast?.("已添加到在线播放队列"); }} aria-label={`添加 ${song.name} 到在线播放队列`} title="添加到在线播放队列"><Icon name="plus" size={15} /></button></div></td>
      </tr>;
});
