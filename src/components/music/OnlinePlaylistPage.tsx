import { useEffect, useRef, useState } from "react";
import type { NeteasePlaylistDetail, Playlist } from "../../lib/music/types";
import { musicService } from "../../lib/music/service";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import { neteaseArtworkUrl } from "../../lib/music/artwork";
import { player } from "../../lib/player";
import { OnlineSongList } from "./OnlineSongList";

export function OnlinePlaylistPage({ playlist, active, onBack, showToast, backLabel = "我的歌单" }: {
  playlist: Playlist; active: boolean; onBack: () => void; showToast?: (text: string) => void; backLabel?: string;
}) {
  const source = playlist.source ?? "netease";
  const [detail, setDetail] = useState<NeteasePlaylistDetail | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [retry, setRetry] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!active) return;
    heading.current?.focus();
    const scope = new RequestScope(), id = scope.start();
    setLoading(true); setError("");
    void musicService.playlistDetail(playlist.id, musicContext(scope, id), source, playlist.trackCount)
      .then(value => { if (scope.isCurrent(id)) setDetail(value); })
      .catch(cause => { if (scope.isCurrent(id) && !(cause instanceof RequestCancelled)) setError(String(cause)); })
      .finally(() => { if (scope.isCurrent(id)) setLoading(false); });
    return () => scope.cancel();
  }, [playlist.id, active, retry, source, playlist.trackCount]);
  const songs = detail?.songs ?? [];
  const cover = neteaseArtworkUrl(detail?.coverImgUrl || playlist.coverImgUrl || songs.find(song => song.pic)?.pic || "");
  const play = (index: number) => { if (!loading && !error && detail && detail.complete !== false) void player.setQueue(songs, index); };
  return <section className="artist-page online-playlist-page" aria-label={source === "qqmusic" ? "QQ音乐歌单详情" : source === "kugou" ? "酷狗歌单详情" : "网易云歌单详情"} hidden={!active}>
    <div className="artist-navigation"><button onClick={onBack}>← 返回{backLabel}</button><span>{source === "qqmusic" ? "QQ音乐" : source === "kugou" ? "酷狗音乐" : "网易云音乐"} · 歌单</span></div>
    <div className="artist-page-content">
    <div className="artist-hero">
      <div className="playlist-cover">{cover ? <img src={cover} alt="歌单封面" /> : <span>♪</span>}</div>
      <div className="artist-intro"><h1 ref={heading} tabIndex={-1}>{detail?.name ?? playlist.name}</h1>
        <div className="artist-stats"><span>作者：{detail?.creator ?? "正在读取…"}</span>
          <span>{detail?.playCount == null ? "播放量暂未提供" : `播放量 ${detail.playCount.toLocaleString("zh-CN")}`}</span>
          <span>{detail?.trackCount ?? playlist.trackCount} 首</span></div>
        <button className="artist-play-all" disabled={loading || !!error || !songs.length || detail?.complete === false} onClick={() => play(0)}>▶ 播放全部</button>
      </div>
    </div>
    {loading && <p className="artist-notice" role="status">正在读取完整歌单…</p>}
    {detail?.notice && <p className="artist-notice" role="status">{detail.notice}</p>}
    {error && <p className="artist-notice" role="alert">{error}<button onClick={() => setRetry(x => x + 1)}>重试</button></p>}
    {!loading && !error && !songs.length && <p className="artist-notice">该歌单是空的</p>}
    {!loading && !error && <OnlineSongList disabled={detail?.complete === false} songs={songs} label={`${playlist.name}的歌曲`} onPlay={play} showToast={showToast} />}
    </div>
  </section>;
}
