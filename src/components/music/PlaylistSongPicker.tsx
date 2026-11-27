import { useEffect, useMemo, useRef, useState } from "react";
import { LibraryDialog } from "./LibraryDialog";
import { TrackArtwork } from "./TrackArtwork";
import { MusicSourceTag } from "./MusicPlatformIcon";
import { indexLibraryTrack, libraryQuery } from "../../lib/music/librarySearch";
import { libraryTrack, listLibrary, type LibraryTrack } from "../../lib/music/library";
import { toSong } from "../../lib/music/bridge";
import { playlists } from "../../lib/music/playlists";
import { musicService } from "../../lib/music/service";
import { musicContext } from "../../lib/music/context";
import { musicSourceLabels, type Song, type SourceId } from "../../lib/music/types";
import { RequestCancelled, RequestScope } from "../../lib/requests";

const sources = ["netease", "kugou", "qqmusic", "local"] as const;
const songKey = (song: Song) => song.source + ":" + song.id;

export function PlaylistSongPicker({ id, combined = false, onClose, onAdded }: {
  id: string; combined?: boolean; onClose: () => void; onAdded: (count: number) => void;
}) {
  const [tracks, setTracks] = useState<LibraryTrack[]>([]);
  const [source, setSource] = useState<SourceId>("local");
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<Song[]>([]);
  const [searched, setSearched] = useState(false);
  const [checked, setChecked] = useState(new Map<string, Song>());
  const [page, setPage] = useState(0);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [libraryError, setLibraryError] = useState("");
  const mounted = useRef(false), guard = useRef(false);
  const requests = useRef(new RequestScope());
  useEffect(() => {
    mounted.current = true;
    void listLibrary().then(value => { if (mounted.current) setTracks(value.tracks); })
      .catch(cause => { if (mounted.current) setLibraryError(String(cause)); })
      .finally(() => { if (mounted.current) setLibraryLoading(false); });
    return () => { mounted.current = false; requests.current.cancel(); };
  }, []);
  const searchIndex = useMemo(() => tracks.map(indexLibraryTrack), [tracks]);
  const filtered = useMemo(() => searchIndex.filter(libraryQuery(source === "local" ? query : "")), [searchIndex, source, query]);
  const visible = source === "local"
    ? filtered.slice(page * 100, (page + 1) * 100).map(({ track }) => ({ song: toSong(libraryTrack(track)), available: track.availability === "available" }))
    : remote.map(song => ({ song, available: true }));
  const setVisibleChecked = (songs: Song[], value: boolean) => setChecked(previous => {
    const next = new Map(previous);
    for (const song of songs) {
      const key = songKey(song);
      if (!value) next.delete(key);
      else next.set(key, song);
    }
    return next;
  });
  const switchSource = (next: SourceId) => {
    if (next === source || busy) return;
    requests.current.cancel();
    setSource(next); setPage(0); setRemote([]); setSearched(false); setSearching(false); setError("");
  };
  const searchOnline = async () => {
    if (source === "local" || !query.trim() || busy) return;
    const scope = requests.current, request = scope.start();
    setSearching(true); setRemote([]); setSearched(true); setError("");
    try {
      const result = await musicService.search(source, query.trim(), musicContext(scope, request));
      if (scope.isCurrent(request)) setRemote([...new Map(result.items.map(toSong).map(song => [songKey(song), song])).values()]);
    } catch (cause) {
      if (scope.isCurrent(request) && !(cause instanceof RequestCancelled)) setError(String(cause));
    } finally { if (scope.isCurrent(request)) setSearching(false); }
  };
  const save = async () => {
    if (guard.current || !checked.size) return;
    guard.current = true; setBusy(true); setError("");
    try {
      const result = await playlists.add(id, [...checked.values()]);
      if (!result.persisted) throw Error("后端未确认添加成功");
      window.dispatchEvent(new Event("wb-playlists-changed"));
      if (mounted.current) onAdded(result.added);
    } catch (cause) { if (mounted.current) setError(String(cause)); }
    finally { guard.current = false; if (mounted.current) setBusy(false); }
  };
  const loading = source === "local" ? libraryLoading : searching;
  const visibleAvailable = visible.filter(row => row.available).map(row => row.song);
  const allVisible = visibleAvailable.length > 0 && visibleAvailable.every(song => checked.has(songKey(song)));
  return <LibraryDialog title="添加歌曲" locked={busy} onClose={onClose}>
    {combined && <div className="mp-playlist-actions playlist-picker-sources" role="group" aria-label="歌曲来源">
      {sources.map(id => <button key={id} type="button" disabled={busy} aria-pressed={source === id} onClick={() => switchSource(id)}>{musicSourceLabels[id]}</button>)}
    </div>}
    <form className="playlist-picker-search" onSubmit={event => { event.preventDefault(); void searchOnline(); }}>
      <input className="input" aria-label={source === "local" ? "搜索曲库歌曲" : "搜索" + musicSourceLabels[source]}
        placeholder="搜索标题、歌手或专辑" value={query} disabled={busy} onChange={event => { setQuery(event.target.value); setPage(0); }} />
      {source !== "local" && <button type="submit" className="btn btn-soft" disabled={busy || searching || !query.trim()}>搜索</button>}
    </form>
    {loading && <p role="status">{source === "local" ? "读取本地曲库…" : "正在搜索…"}</p>}
    {(error || (source === "local" && libraryError)) && <p role="alert">{error || libraryError}</p>}
    {visibleAvailable.length > 0 && <label className="music-batch-toggle"><input type="checkbox" disabled={busy} checked={allVisible}
      onChange={event => setVisibleChecked(visibleAvailable, event.target.checked)} />全选本页</label>}
    <div className="mp-song-picker">{visible.map(({ song, available }) => <label key={songKey(song)}>
      <input type="checkbox" aria-label={song.name + " · " + (song.artist || "未知歌手") + (!available ? "（文件不可用）" : "")} disabled={busy || !available} checked={checked.has(songKey(song))} onChange={event => setVisibleChecked([song], event.target.checked)} />
      <TrackArtwork song={song} />
      <span>{song.name} · {song.artist || "未知歌手"}{!available ? "（文件不可用）" : ""}</span>
      {combined && <MusicSourceTag source={song.source} />}
    </label>)}</div>
    {!loading && !visible.length && (source === "local" || searched) && <p>{source === "local" ? "没有匹配的歌曲，请先导入本地曲库。" : "没有匹配的歌曲。"}</p>}
    {source === "local" && filtered.length > 100 && <div className="mp-playlist-actions"><button disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button><span>{page + 1} / {Math.ceil(filtered.length / 100)}</span><button disabled={(page + 1) * 100 >= filtered.length} onClick={() => setPage(page + 1)}>下一页</button></div>}
    <div className="modal-actions song-picker-footer"><span>已选 {checked.size} 首</span><button className="btn btn-soft" disabled={busy} onClick={onClose}>取消</button><button className="btn btn-primary" disabled={busy || !checked.size} onClick={() => void save()}>{busy ? "添加中…" : "加入歌单"}</button></div>
  </LibraryDialog>;
}
