import { useEffect, useMemo, useRef, useState } from "react";
import { LibraryDialog } from "./LibraryDialog";
import { libraryTrack, listLibrary, type LibraryTrack } from "../../lib/music/library";
import { toSong } from "../../lib/music/bridge";
import { playlists } from "../../lib/music/playlists";

export function PlaylistSongPicker({ id, onClose, onAdded }: { id: string; onClose: () => void; onAdded: (count: number) => void }) {
  const [tracks, setTracks] = useState<LibraryTrack[]>([]), [query, setQuery] = useState("");
  const [checked, setChecked] = useState(new Set<string>()), [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const mounted = useRef(false), guard = useRef(false);
  useEffect(() => {
    mounted.current = true;
    void listLibrary().then(value => { if (mounted.current) setTracks(value.tracks); })
      .catch(cause => { if (mounted.current) setError(String(cause)); })
      .finally(() => { if (mounted.current) setLoading(false); });
    return () => { mounted.current = false; };
  }, []);
  const searchIndex = useMemo(() => tracks.map(track => ({ track,
    text: `${track.title} ${track.artists.join(" ")} ${track.album ?? ""}`.toLocaleLowerCase() })), [tracks]);
  const filtered = useMemo(() => {
    const needle = query.toLocaleLowerCase();
    return searchIndex.filter(item => item.text.includes(needle)).map(item => item.track);
  }, [searchIndex, query]);
  const save = async () => {
    if (guard.current || !checked.size) return;
    guard.current = true; setBusy(true); setError("");
    try {
      const result = await playlists.add(id, tracks.filter(t => checked.has(t.id)).map(t => toSong(libraryTrack(t))));
      if (!result.persisted) throw Error("后端未确认添加成功");
      window.dispatchEvent(new Event("wb-playlists-changed"));
      if (mounted.current) onAdded(result.added);
    } catch (cause) { if (mounted.current) setError(String(cause)); }
    finally { guard.current = false; if (mounted.current) setBusy(false); }
  };
  return <LibraryDialog title="添加歌曲" locked={busy} onClose={onClose}>
    <input className="input" aria-label="搜索曲库歌曲" placeholder="搜索标题、歌手或专辑" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} />
    {loading && <p role="status">读取本地曲库…</p>}
    {error && <p role="alert">{error}</p>}
    <div className="mp-song-picker">{filtered.slice(page * 100, (page + 1) * 100).map(track => <label key={track.id}>
      <input type="checkbox" disabled={busy || track.availability !== "available"} checked={checked.has(track.id)} onChange={e => setChecked(previous => {
        const next = new Set(previous); if (e.target.checked) next.add(track.id); else next.delete(track.id); return next;
      })} />
      <span>{track.title} · {track.artists.join(" / ") || "未知歌手"}{track.availability !== "available" ? "（文件不可用）" : ""}</span>
    </label>)}</div>
    {!loading && !filtered.length && <p>没有匹配的歌曲，请先导入本地曲库。</p>}
    {filtered.length > 100 && <div className="mp-playlist-actions"><button disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button><span>{page + 1} / {Math.ceil(filtered.length / 100)}</span><button disabled={(page + 1) * 100 >= filtered.length} onClick={() => setPage(page + 1)}>下一页</button></div>}
    <div className="modal-actions song-picker-footer"><span>已选 {checked.size} 首</span><button className="btn btn-soft" disabled={busy} onClick={onClose}>取消</button><button className="btn btn-primary" disabled={busy || loading || !checked.size} onClick={() => void save()}>{busy ? "添加中…" : "加入歌单"}</button></div>
  </LibraryDialog>;
}
