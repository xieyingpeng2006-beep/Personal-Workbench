import { useEffect, useRef, type ReactNode } from "react";
import type { LocalPlaylist, PlaylistItem } from "../../lib/music/playlists";
import { requestAddToPlaylist } from "../../lib/music/playlists";
import { player, fmtTime } from "../../lib/player";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { Icon } from "../../lib/icons";
import { TrackArtwork } from "./TrackArtwork";
import "../../styles/localPlaylist.css";

/** Local-only presentation; persistence and source-specific playback stay in LocalPlaylists. */
export function LocalPlaylistPage({ playlist, items, loading, busy, error, notice, descending, actions,
  onBack, onAdd, onPlay, onRemove, onSort }: {
  playlist: LocalPlaylist; items: PlaylistItem[]; loading: boolean; busy: boolean;
  error: string; notice: string; descending: boolean; actions: ReactNode;
  onBack: () => void; onAdd: () => void; onPlay: (item?: PlaylistItem) => void;
  onRemove: (item: PlaylistItem) => void; onSort: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const current = usePlayerValue(() => player.song ? `${player.song.source}:${player.song.id}` : "");
  useEffect(() => { heading.current?.focus(); }, [playlist.id]);
  const cover = playlist.artwork ?? items.find(item => item.valid && item.song.pic)?.song;
  return <section className="artist-page local-playlist-page" aria-label="本地歌单详情" aria-busy={busy || loading}>
    <div className="artist-navigation">
      <button disabled={busy} onClick={onBack}>← 返回我的歌单</button>
      <span title={`本地歌单 - ${playlist.name}`}>本地歌单 - {playlist.name}</span>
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
            <details className="local-playlist-tools"><summary>更多操作</summary><div className="local-playlist-menu">{actions}</div></details>
          </div>
        </div>
      </div>
      {error && <p className="artist-notice" role="alert">{error}</p>}
      {notice && <p className="artist-notice" role="status">{notice}</p>}
      {loading && <p className="artist-notice" role="status">读取歌单中…</p>}
      {!loading && !items.length && <p className="artist-notice">歌单还是空的，可点击“添加歌曲”或右键歌曲添加。</p>}
      <div className="online-song-scroll" role="region" aria-label={`${playlist.name}的歌曲`} tabIndex={0}>
        <table className="online-song-list">
          <thead><tr><th scope="col">#</th><th scope="col" aria-sort={descending ? "descending" : "ascending"}><button className="local-playlist-sort" aria-label="按歌单歌曲标题排序" onClick={onSort}>歌曲 {descending ? "↓" : "↑"}</button></th><th scope="col">歌手</th><th scope="col">专辑</th><th scope="col">时长</th><th scope="col">操作</th></tr></thead>
          <tbody>{items.map((item, index) => {
            const song = item.song, selected = current === `${song.source}:${song.id}`;
            return <tr key={item.id} className={`${selected ? "is-current " : ""}${item.valid ? "" : "is-unavailable"}`} aria-current={selected || undefined}
              onDoubleClick={() => onPlay(item)} onContextMenu={event => requestAddToPlaylist(event, song)}>
              <td className="online-number">{String(index + 1).padStart(2, "0")}</td>
              <td><button className="online-song-title" disabled={!item.valid || busy || loading} onClick={() => onPlay(item)} aria-label={`播放 ${song.name}`}><TrackArtwork song={song} /><span><strong title={song.name}>{song.name}</strong>{!item.valid && <small title={item.reason ?? ""}>失效</small>}</span></button></td>
              <td title={song.artist}>{song.artist || "未知歌手"}</td><td title={song.album}>{song.album || "未知专辑"}</td>
              <td className="online-duration">{song.durationMs > 0 ? fmtTime(song.durationMs / 1000) : "—"}</td>
              <td><div className="online-actions"><button disabled={!item.valid || busy || loading} aria-label={`立即播放 ${song.name}`} title="播放" onClick={() => onPlay(item)}><Icon name="play" size={15} /></button><button disabled={busy} aria-label={`从歌单移除${song.name}`} title="从歌单移除" onClick={() => onRemove(item)}><Icon name="close" size={15} /></button></div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </div>
  </section>;
}
