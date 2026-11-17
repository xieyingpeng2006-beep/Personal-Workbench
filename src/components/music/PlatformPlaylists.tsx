import { useEffect, useRef, useState } from "react";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import { musicService } from "../../lib/music/service";
import type { Playlist, SourceId } from "../../lib/music/types";
import { LocalPlaylists } from "./LocalPlaylists";
import type { LocalPlaylist } from "../../lib/music/playlists";
import { MusicSourceIcon } from "./MusicPlatformIcon";
import { TrackArtwork } from "./TrackArtwork";

const playlistPlatforms = [
  { id: "local", name: "本地", label: "本地歌单" },
  { id: "netease", name: "网易云", label: "网易云歌单" },
  { id: "kugou", name: "酷狗", label: "酷狗歌单" },
  { id: "qqmusic", name: "QQ音乐", label: "QQ音乐歌单" },
] as const;

export function PlatformPlaylists({ initialSource = "local", onOpen, onOpenLocal, showToast }: {
  initialSource?: SourceId; onOpen: (playlist: Playlist) => void; showToast?: (text: string) => void;
  onOpenLocal?: (playlist: LocalPlaylist) => void;
}) {
  const [source, setSource] = useState(initialSource);
  return <><div className="mp-playlist-tabs" role="tablist" aria-label="歌单平台">
    {playlistPlatforms.map(({ id, name, label }) => <button key={id} type="button" role="tab" aria-label={label}
      aria-selected={source === id} data-platform={id} className="music-source-pill" onClick={() => setSource(id)}>
      <MusicSourceIcon source={id} /><span>{name}</span>
    </button>)}
  </div>{source === "local" ? <LocalPlaylists showToast={showToast} onOpen={onOpenLocal} /> : <RemotePlaylists key={source} source={source} onOpen={onOpen} />}</>;
}

function RemotePlaylists({ source, onOpen }: { source: Exclude<SourceId, "local">; onOpen: (playlist: Playlist) => void }) {
  const [rows, setRows] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => musicService.onAccountChanged(id => { if (id === source && mounted.current) setRevision(v => v + 1); }), [source]);
  useEffect(() => {
    const scope = new RequestScope(), id = scope.start(), ctx = musicContext(scope, id);
    setLoading(true); setError(""); setRows([]);
    const task = musicService.playlists(source, ctx);
    void task.then(items => { if (scope.isCurrent(id)) setRows(items.map(row => ({ ...row, source }))); })
      .catch(cause => { if (scope.isCurrent(id) && !(cause instanceof RequestCancelled)) setError(String(cause)); })
      .finally(() => { if (scope.isCurrent(id)) setLoading(false); });
    return () => scope.cancel();
  }, [source, revision]);
  return <div className="mp-pls-sheet">
    <div className="mp-list-head mp-playlist-tools"><button type="button" onClick={() => setRevision(v => v + 1)} disabled={loading}>刷新</button></div>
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
