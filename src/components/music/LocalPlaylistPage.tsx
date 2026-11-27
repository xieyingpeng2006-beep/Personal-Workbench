import { useEffect, useRef, type ReactNode } from "react";
import type { LocalPlaylist, PlaylistItem } from "../../lib/music/playlists";
import { requestAddToPlaylist } from "../../lib/music/playlists";
import { player, fmtTime } from "../../lib/player";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { Icon } from "../../lib/icons";
import { TrackArtwork } from "./TrackArtwork";
import { MusicSourceTag } from "./MusicPlatformIcon";
import "../../styles/localPlaylist.css";

/** Presentation for playlists saved in the app. */
export function LocalPlaylistPage({ playlist, items, loading, busy, error, notice, sort, actions,
  onBack, onAdd, onPlay, onRemove, onSort, onMove, onSavedOrder,
  batch, onToggleBatch, checked, onCheck, onRemoveBatch }: {
  playlist: LocalPlaylist; items: PlaylistItem[]; loading: boolean; busy: boolean;
  error: string; notice: string; sort: "saved" | "asc" | "desc"; actions: ReactNode;
  onBack: () => void; onAdd: () => void; onPlay: (item?: PlaylistItem) => void;
  onRemove: (item: PlaylistItem) => void; onSort: () => void;
  onMove?: (ids: string[], up: boolean) => void;
  onSavedOrder: () => void;
  batch: boolean;
  onToggleBatch: () => void;
  checked: ReadonlySet<string>;
  onCheck: (ids: string[], value: boolean) => void;
  onRemoveBatch: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const current = usePlayerValue(() => player.song ? `${player.song.source}:${player.song.id}` : "");
  useEffect(() => { heading.current?.focus(); }, [playlist.id]);
  const cover = playlist.artwork ?? items.find(item => item.valid && item.song.pic)?.song;
  const hasOnlineTracks = playlist.combined || items.some(item => item.song.source !== "local");
  const label = playlist.combined ? "综合歌单" : "本地歌单";
  const ids = items.map(item => item.id);
  const canMoveUp = ids.some((id, index) => checked.has(id) && index > 0 && !checked.has(ids[index - 1]));
  const canMoveDown = ids.some((id, index) => checked.has(id) && index + 1 < ids.length && !checked.has(ids[index + 1]));
  return <section className={"artist-page local-playlist-page" + (playlist.combined ? " combined-playlist-page" : "") + (onMove && !batch ? " playlist-can-move" : "")} aria-label={label + "详情"} aria-busy={busy || loading}>
    <div className="artist-navigation">
      <button disabled={busy} onClick={onBack}>← 返回我的歌单</button>
      <span title={label + " - " + playlist.name}>{label} - {playlist.name}</span>
    </div>
    <div className="artist-page-content">
      <div className="artist-hero">
        <div className="playlist-cover"><TrackArtwork song={cover ?? undefined} /></div>
        <div className="artist-intro">
          <h1 ref={heading} tabIndex={-1}>{playlist.name}</h1>
          <div className="artist-stats"><span>我创建的歌单</span><span>{loading ? playlist.track_count : items.length} 首</span></div>
          <div className="local-playlist-primary">
            <button className="artist-play-all" disabled={busy || loading || !items.some(item => item.valid)} onClick={() => onPlay()}><Icon name="play" size={16} />播放全部</button>
            <button className="local-playlist-add" disabled={busy || loading} onClick={onAdd}><Icon name="plus" size={16} />添加歌曲</button>
            <button className="local-playlist-add" disabled={busy || loading || !items.length} aria-pressed={batch} onClick={onToggleBatch}>{batch ? "退出批量" : "批量操作"}</button>
            <details className="local-playlist-tools"><summary>更多操作</summary><div className="local-playlist-menu">{actions}</div></details>
          </div>
        </div>
      </div>
      {error && <p className="artist-notice" role="alert">{error}</p>}
      {notice && <p className="artist-notice" role="status">{notice}</p>}
      {loading && <p className="artist-notice" role="status">读取歌单中…</p>}
      {!loading && !items.length && <p className="artist-notice">歌单还是空的，可点击“添加歌曲”或右键歌曲添加。</p>}
      {batch && <div className="music-batch-actions mp-playlist-actions" role="group" aria-label="歌单批量操作">
        <label className="music-batch-toggle"><input type="checkbox" checked={ids.length > 0 && ids.every(id => checked.has(id))}
          disabled={busy || loading || !ids.length} onChange={event => onCheck(ids, event.target.checked)} />全选</label>
        <span>已选 {checked.size} 首</span>
        <button disabled={busy || loading || !checked.size} onClick={onRemoveBatch}>批量移出</button>
        {onMove ? <>
          <button disabled={busy || loading || !canMoveUp} onClick={() => onMove([...checked], true)}>批量上移</button>
          <button disabled={busy || loading || !canMoveDown} onClick={() => onMove([...checked], false)}>批量下移</button>
        </> : <button disabled={busy || loading} onClick={onSavedOrder}>按保存顺序编辑</button>}
      </div>}
      <div className="online-song-scroll" role="region" aria-label={`${playlist.name}的歌曲`} tabIndex={0}>
        <table className="online-song-list">
          <thead><tr><th scope="col">#</th><th scope="col" aria-sort={sort === "saved" ? "none" : sort === "desc" ? "descending" : "ascending"}><button className="local-playlist-sort" aria-label="按歌单歌曲标题排序" onClick={onSort}>歌曲{sort === "asc" ? " ↑" : sort === "desc" ? " ↓" : ""}</button></th><th scope="col">歌手</th>{playlist.combined && <th scope="col">来源</th>}<th scope="col">专辑</th><th scope="col">时长</th><th scope="col">操作</th></tr></thead>
          <tbody>{items.map((item, index) => {
            const song = item.song, selected = current === `${song.source}:${song.id}`;
            return <tr key={item.id} className={`${selected ? "is-current " : ""}${item.valid ? "" : "is-unavailable"}`} aria-current={selected || undefined}
              onDoubleClick={() => { if (!batch) onPlay(item); }} onContextMenu={event => requestAddToPlaylist(event, song)}>
              <td className="online-number">{batch
                ? <input type="checkbox" aria-label={"选择 " + song.name} checked={checked.has(item.id)}
                    disabled={busy || loading} onChange={event => onCheck([item.id], event.target.checked)} />
                : String(index + 1).padStart(2, "0")}</td>
              <td><button className="online-song-title" disabled={!item.valid || busy || loading} onClick={() => onPlay(item)} aria-label={`播放 ${song.name}`}><TrackArtwork song={song} /><span><strong title={song.name}>{song.name}</strong>{!item.valid && <small title={item.reason ?? ""}>失效</small>}</span></button></td>
              <td title={song.artist}>{song.artist || "未知歌手"}{!playlist.combined && hasOnlineTracks && <MusicSourceTag source={song.source} />}</td>{playlist.combined && <td><MusicSourceTag source={song.source} /></td>}<td title={song.album}>{song.album || "未知专辑"}</td>
              <td className="online-duration">{song.durationMs > 0 ? fmtTime(song.durationMs / 1000) : "—"}</td>
              <td><div className="online-actions"><button disabled={!item.valid || busy || loading} aria-label={`立即播放 ${song.name}`} title="播放" onClick={() => onPlay(item)}><Icon name="play" size={15} /></button>{onMove && !batch && <><button disabled={busy || loading || index === 0} aria-label={"上移 " + song.name} title="上移" onClick={() => onMove([item.id], true)}>↑</button><button disabled={busy || loading || index === items.length - 1} aria-label={"下移 " + song.name} title="下移" onClick={() => onMove([item.id], false)}>↓</button></>}<button disabled={busy} aria-label={`从歌单移除${song.name}`} title="从歌单移除" onClick={() => onRemove(item)}><Icon name="close" size={15} /></button></div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </div>
  </section>;
}
