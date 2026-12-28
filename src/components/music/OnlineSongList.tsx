import { memo, useCallback, useMemo, useState } from "react";
import { player, type Song } from "../../lib/player";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { TrackArtwork } from "./TrackArtwork";
import { requestAddToPlaylist } from "../../lib/music/playlists";
import { favoriteKey, toggleMusicFavorite, useMusicFavorites } from "../../lib/music/favorites";
import { SaveSongsDialog } from "./PlaylistContextMenu";
import { Icon } from "../../lib/icons";

function duration(ms: number) {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Shared search/artist rows follow the local library's 56px rows and theme tokens. */
export const OnlineSongList = memo(function OnlineSongList({
  songs,
  label,
  onPlay,
  showToast,
  disabled = false,
  batch = false,
  checked,
  onToggleCheck,
}: {
  songs: Song[];
  label: string;
  disabled?: boolean;
  onPlay?: (index: number) => void;
  showToast?: (text: string) => void;
  batch?: boolean;
  checked?: ReadonlySet<string>;
  onToggleCheck?: (key: string, value: boolean) => void;
}) {
  const current = usePlayerValue(() => player.song ? `${player.song.source}:${player.song.id}` : "");
  const favorites = useMusicFavorites();
  const favSet = useMemo(() => new Set(favorites.map(f => f.key)), [favorites]);
  const [savingSong, setSavingSong] = useState<Song | null>(null);
  const play = useCallback((index: number) => {
    if (!disabled) {
      if (onPlay) onPlay(index);
      else void player.setQueue(songs, index);
    }
  }, [disabled, onPlay, songs]);
  return <>
    <div className="online-song-scroll" role="region" aria-label={label} tabIndex={0}>
      <table className="online-song-list">
        <thead>
          <tr>
            <th scope="col" className="online-number">#</th>
            <th scope="col"><span className="online-artwork-heading">歌曲</span></th>
            <th scope="col">歌手</th>
            <th scope="col">专辑</th>
            <th scope="col">时长</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          {songs.map((song, index) => {
            const key = favoriteKey(song);
            return (
              <OnlineSongRow
                key={`${song.source}:${song.id}:${index}`}
                song={song}
                index={index}
                selected={current === `${song.source}:${song.id}`}
                liked={favSet.has(key)}
                disabled={disabled}
                batch={batch}
                isChecked={!!checked?.has(key)}
                onToggleCheck={onToggleCheck ? (val) => onToggleCheck(key, val) : undefined}
                onQuickAddPlaylist={setSavingSong}
                play={play}
                showToast={showToast}
              />
            );
          })}
        </tbody>
      </table>
    </div>
    {savingSong && (
      <SaveSongsDialog
        songs={[savingSong]}
        onClose={() => setSavingSong(null)}
        onSaved={res => showToast?.(`已添加 ${res.added} 首歌曲`)}
      />
    )}
  </>;
});

const OnlineSongRow = memo(function OnlineSongRow({
  song,
  index,
  selected,
  liked,
  disabled,
  batch,
  isChecked,
  onToggleCheck,
  onQuickAddPlaylist,
  play,
  showToast,
}: {
  song: Song;
  index: number;
  selected: boolean;
  liked: boolean;
  disabled: boolean;
  batch: boolean;
  isChecked: boolean;
  onToggleCheck?: (value: boolean) => void;
  onQuickAddPlaylist: (song: Song) => void;
  play: (index: number) => void;
  showToast?: (text: string) => void;
}) {
  return (
    <tr
      className={selected ? "is-current" : ""}
      data-source={song.source}
      aria-current={selected ? "true" : undefined}
      onDoubleClick={() => { if (!batch) play(index); }}
      onContextMenu={event => requestAddToPlaylist(event, song)}
    >
      <td className="online-number">
        {batch && onToggleCheck ? (
          <input type="checkbox" aria-label={`选择 ${song.name}`} checked={isChecked} onChange={e => onToggleCheck(e.target.checked)} />
        ) : String(index + 1).padStart(2, "0")}
      </td>
      <td>
        <button disabled={disabled} className="online-song-title" onClick={() => { if (batch && onToggleCheck) onToggleCheck(!isChecked); else play(index); }} aria-label={`播放 ${song.name}`}>
          <TrackArtwork song={song} />
          <span>
            <strong title={song.name}>
              {selected && <span className="mp-playing-bars" aria-hidden="true"><Icon name="rhythm" size={13} /></span>}
              {song.name}
            </strong>
            {song.fee === 1 && <i className="mp-fee">VIP</i>}
          </span>
        </button>
      </td>
      <td title={song.artist}>{song.artist || "未知歌手"}</td>
      <td title={song.album}>{song.album || "未知专辑"}</td>
      <td className="online-duration">{duration(song.durationMs)}</td>
      <td>
        <div className="online-actions">
          <button type="button" disabled={disabled} onClick={() => play(index)} aria-label={`立即播放 ${song.name}`} title="播放">
            <Icon name="play" size={14} />
          </button>
          <button
            type="button"
            className={"mp-fav-btn" + (liked ? " is-liked" : "")}
            data-source={song.source}
            aria-pressed={liked}
            disabled={disabled}
            onClick={() => {
              const nowLiked = toggleMusicFavorite(song);
              showToast?.(nowLiked ? `已收藏《${song.name}》到综合收藏` : `已取消收藏《${song.name}》`);
            }}
            aria-label={liked ? `取消收藏 ${song.name}` : `收藏 ${song.name}`}
            title={liked ? "取消收藏" : "收藏到综合收藏"}
          >
            <Icon name="heart" size={14} />
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              player.insertOneShot([song]);
              showToast?.(`已一次性插播《${song.name}》（播完自动出队）`);
            }}
            aria-label={`一次性插播 ${song.name}`}
            title="一次性插播（播完自动出队）"
          >
            <Icon name="list-plus" size={14} />
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => { player.addToQueue(song); showToast?.("已添加到在线播放队列"); }}
            aria-label={`添加 ${song.name} 到在线播放队列`}
            title="添加到在线播放队列"
          >
            <Icon name="plan" size={14} />
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onQuickAddPlaylist(song)}
            aria-label={`快捷添加 ${song.name} 到歌单`}
            title="快捷添加到自建/综合歌单"
          >
            <Icon name="plus" size={14} />
          </button>
        </div>
      </td>
    </tr>
  );
});
