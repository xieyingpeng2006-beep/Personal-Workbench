import { useEffect, useRef, useState } from "react";
import type { NeteaseArtist, Song } from "../../lib/music/types";
import { musicService } from "../../lib/music/service";
import { musicContext } from "../../lib/music/context";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { player } from "../../lib/player";
import { OnlineSongList } from "./OnlineSongList";
import { neteaseArtworkUrl } from "../../lib/music/artwork";

export type ArtistPreview = { artist: NeteaseArtist; songs?: Song[]; error?: string };

export function ArtistAvatar({ artist }: { artist: NeteaseArtist }) {
  const [failed, setFailed] = useState("");
  return <span className="artist-avatar">{artist.avatar && failed !== artist.avatar
    ? <img src={neteaseArtworkUrl(artist.avatar)} alt={`${artist.name}的头像`} onError={() => setFailed(artist.avatar)} />
    : <span aria-label={`${artist.name}的头像`}>{artist.name.slice(0, 1)}</span>}</span>;
}

export function ArtistPage({ preview, active, onBack, showToast, source = "netease" }: {
  preview: ArtistPreview; source?: "netease" | "kugou" | "qqmusic"; active: boolean; onBack: () => void; showToast?: (text: string) => void;
}) {
  const [artist, setArtist] = useState(preview.artist);
  const [songs, setSongs] = useState<Song[]>(preview.songs ?? []);
  const [loading, setLoading] = useState(true), [detailError, setDetailError] = useState("");
  const [songError, setSongError] = useState(""), [retry, setRetry] = useState(0);
  const [expandedBrief, setExpandedBrief] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (active) heading.current?.focus(); }, [active, preview.artist.id]);
  useEffect(() => {
    if (!active) return;
    const scope = new RequestScope(), id = scope.start(), ctx = musicContext(scope, id);
    setLoading(true); setDetailError(""); setSongError("");
    const details = musicService.artistDetail(preview.artist.id, ctx, source, preview.artist.name).then(value => { if (scope.isCurrent(id)) setArtist(value); }).catch(error => {
      if (scope.isCurrent(id) && !(error instanceof RequestCancelled)) setDetailError(String(error));
    });
    const tracks = (preview.songs && !retry ? Promise.resolve(preview.songs) : musicService.artistSongs(preview.artist.id, ctx, source, preview.artist.name))
      .then(rows => { if (scope.isCurrent(id)) setSongs(rows); }).catch(error => {
        if (scope.isCurrent(id) && !(error instanceof RequestCancelled)) setSongError(String(error));
      });
    void Promise.all([details, tracks]).finally(() => { if (scope.isCurrent(id)) setLoading(false); });
    return () => scope.cancel();
  }, [preview.artist.id, active, retry, source]);
  return <section className="artist-page" aria-label="歌手主页" hidden={!active}>
    <div className="artist-navigation"><button onClick={onBack}>← 返回搜索</button><span>{source === "qqmusic" ? "QQ音乐" : source === "kugou" ? "酷狗音乐" : "网易云音乐"} · 歌手</span></div>
    <div className="artist-page-content">
    <div className="artist-hero">
      <ArtistAvatar artist={artist} />
      <div className="artist-intro"><span className="artist-eyebrow">ARTIST / 歌手</span><h1 ref={heading} tabIndex={-1}>{artist.name}</h1>
        <div className="artist-stats"><span>{artist.fans === null ? "粉丝数暂未提供" : `${artist.fans.toLocaleString("zh-CN")} 位粉丝`}</span>
          {artist.songCount !== null && <span>{artist.songCount} 首作品</span>}</div>
        <p id={`artist-brief-${artist.id}`} className={`artist-brief${expandedBrief || (artist.brief?.length ?? 0) <= 140 ? " is-expanded" : ""}`}>{artist.brief || (loading ? "正在读取歌手资料…" : "歌手暂无简介")}</p>
        <div className="artist-hero-actions">
        <button className="artist-play-all" disabled={!songs.length} onClick={() => void player.setQueue(songs, 0)}>▶ 播放全部</button>
        {(artist.brief?.length ?? 0) > 140 && <button className="artist-brief-toggle" aria-expanded={expandedBrief} aria-controls={`artist-brief-${artist.id}`} onClick={() => setExpandedBrief(value => !value)}>{expandedBrief ? "收起简介" : "展开简介"}</button>}
        </div>
      </div>
    </div>
    {(detailError || songError) && <div className="artist-notice" role="alert">{songError || detailError}<button onClick={() => setRetry(value => value + 1)}>重试</button></div>}
    <div className="artist-section-heading"><h2>{source === "kugou" ? "匹配作品（最多 100 首）" : "热门歌曲"} <span>{songs.length} 首</span></h2>{loading && <span role="status">正在加载…</span>}</div>
    {!loading && !songError && !songs.length && <p className="artist-notice">该歌手暂未提供热门歌曲</p>}
    <OnlineSongList songs={songs} label={`${artist.name}的热门歌曲`} showToast={showToast} />
    </div>
  </section>;
}
