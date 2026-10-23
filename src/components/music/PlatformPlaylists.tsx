import { useEffect, useRef, useState } from "react";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import { musicService } from "../../lib/music/service";
import type { Playlist, SourceId } from "../../lib/music/types";
import { LocalPlaylists } from "./LocalPlaylists";
import { MusicPlatformBadge } from "./MusicPlatformIcon";
import { TrackArtwork } from "./TrackArtwork";

export function PlatformPlaylists({ initialSource = "local", onOpen, showToast }: {
  initialSource?: SourceId; onOpen: (playlist: Playlist) => void; showToast?: (text: string) => void;
}) {
  const [source, setSource] = useState(initialSource);
  return <><div className="mp-playlist-tabs" role="tablist" aria-label="歌单平台">
    {(["local", "netease", "kugou", "qqmusic"] as const).map(id => <button key={id} role="tab" aria-selected={source === id}
      className={source === id ? "on" : ""} onClick={() => setSource(id)}>{({ local: "本地歌单", netease: "网易云歌单", kugou: "酷狗歌单", qqmusic: "QQ音乐歌单" })[id]}</button>)}
  </div>{source === "local" ? <LocalPlaylists showToast={showToast} /> : <RemotePlaylists key={source} source={source} onOpen={onOpen} />}</>;
}

function RemotePlaylists({ source, onOpen }: { source: Exclude<SourceId, "local">; onOpen: (playlist: Playlist) => void }) {
  const [keyword, setKeyword] = useState("");
  const [query, setQuery] = useState("流行");
  const [rows, setRows] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => musicService.onAccountChanged(id => { if (id === source && mounted.current) setRevision(v => v + 1); }), [source]);
  useEffect(() => {
    const scope = new RequestScope(), id = scope.start(), ctx = musicContext(scope, id);
    setLoading(true); setError(""); setRows([]);
    const task = source === "kugou" ? musicService.searchPlaylists(query, ctx) : musicService.playlists(source, ctx);
    void task.then(items => { if (scope.isCurrent(id)) setRows(items.map(row => ({ ...row, source }))); })
      .catch(cause => { if (scope.isCurrent(id) && !(cause instanceof RequestCancelled)) setError(String(cause)); })
      .finally(() => { if (scope.isCurrent(id)) setLoading(false); });
    return () => scope.cancel();
  }, [source, query, revision]);
  return <div className="mp-pls-sheet">
    <div className="mp-list-head"><MusicPlatformBadge platform={source} /><button onClick={() => setRevision(v => v + 1)} disabled={loading}>刷新</button></div>
    {source === "kugou" && <><p className="online-playlist-note">公开歌单 · 个人账号歌单同步暂不可用。可按名称搜索并查看歌曲。</p>
      <form className="online-playlist-search" onSubmit={event => { event.preventDefault(); if (keyword.trim()) { setQuery(keyword.trim()); setRevision(v => v + 1); } }}>
        <input aria-label="搜索酷狗歌单" placeholder="搜索酷狗歌单…" value={keyword} onChange={event => setKeyword(event.target.value)} />
        <button disabled={loading || !keyword.trim()}>搜索</button>
      </form></>}
    <div className="mp-list-body">
      {loading && <p className="mp-lyric-empty" role="status">正在加载歌单…</p>}
      {error && <p className="mp-lyric-empty" role="alert">{error}<button onClick={() => setRevision(v => v + 1)}>重试</button></p>}
      {!loading && !error && !rows.length && <p className="mp-lyric-empty">暂无歌单</p>}
      {rows.map(row => <div className="mp-list-item" key={row.id} role="button" tabIndex={0} onClick={() => onOpen(row)}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(row); } }}>
        <span className="mp-list-name"><TrackArtwork song={{ source, id: row.id, pic: row.coverImgUrl ?? "" }} /><span>{row.name}</span></span>
        <span className="mp-list-artist">{row.trackCount} 首</span>
      </div>)}
    </div>
  </div>;
}
