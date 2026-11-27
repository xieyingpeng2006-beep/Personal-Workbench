import { indexLibraryTrack, libraryQuery } from "../../lib/music/librarySearch";
import { sortByTitle } from "../../lib/music/sort";
import { TrackArtwork } from "./TrackArtwork";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { RequestCancelled } from "../../lib/requests";
import { player, fmtTime } from "../../lib/player";
import { toSong } from "../../lib/music/bridge";
import { libraryInvoke, libraryTrack, listLibrary, type ImportProgress, type ImportResult, type LibraryRoot, type LibrarySnapshot, type LibraryTrack } from "../../lib/music/library";
import { LibraryDialog, LibraryMetadataEditor, type LibraryMetadata } from "./LibraryDialog";
import { requestAddToPlaylist } from "../../lib/music/playlists";
import { SaveSongsDialog } from "./PlaylistContextMenu";
import { usePlayerValue } from "../../hooks/usePlayerValue";

export function LocalLibrary({ active, showToast }: { active: boolean; showToast?: (message: string) => void }) {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot>({ roots: [], tracks: [] });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [recursive, setRecursive] = useState(true);
  const [query, setQuery] = useState("");
  const [descending, setDescending] = useState(false);
  const failures = usePlayerValue(() => player.localFailures);
  const [page, setPage] = useState(0);
  const [rootsOpen, setRootsOpen] = useState(false);
  const trackList = useRef<HTMLDivElement | null>(null);
  const currentId = usePlayerValue(() => player.song?.source === "local" ? player.song.id : null);
  const [editing, setEditing] = useState<LibraryTrack | null>(null);
  const [duplicates, setDuplicates] = useState(0);
  const [batch, setBatch] = useState(false);
  const [checked, setChecked] = useState(new Set<string>());
  const [saving, setSaving] = useState(false);
  const [removingBatch, setRemovingBatch] = useState(false);
  const [notice, setNotice] = useState("");
  const mounted = useRef(false), operation = useRef(false), readGeneration = useRef(0);
  const job = useRef<string | null>(null);
  const showError = (message: string) => { if (mounted.current) { setError(message); showToast?.(message); } };
  const refresh = useCallback(async () => {
    const generation = ++readGeneration.current;
    setLoading(true);
    try {
      const value = await listLibrary();
      if (mounted.current && generation === readGeneration.current) { setSnapshot(value); setError(""); }
      return true;
    } catch (cause) {
      if (mounted.current && generation === readGeneration.current) setError("曲库读取失败：" + String(cause));
      return false;
    } finally { if (mounted.current && generation === readGeneration.current) setLoading(false); }
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false; readGeneration.current++;
      if (job.current) void libraryInvoke("library_cancel_scan", { requestId: job.current }).catch(() => {});
    };
  }, []);
  useEffect(() => { if (active && !operation.current) void refresh(); }, [active, refresh]);
  useEffect(() => { if (!active) { setEditing(null); setDuplicates(0); setSaving(false); setRemovingBatch(false); } }, [active]);
  useEffect(() => { setPage(0); }, [query]);

  const importFolder = async (root?: LibraryRoot, files?: string[]) => {
    if (operation.current) return;
    operation.current = true; setBusy(true); setError(""); setNotice(""); setProgress(null);
    let unlisten: UnlistenFn | undefined;
    try {
      const paths = files ? (files.length ? files : await libraryInvoke<string[] | null>("library_pick_files")) : null;
      const path = files ? null : root?.canonical_path ?? await libraryInvoke<string | null>("library_pick_folder");
      if ((!path && !paths?.length) || !mounted.current) return;
      const requestId = crypto.randomUUID(); job.current = requestId;
      unlisten = await listen<ImportProgress>("library_import_progress", event => {
        if (mounted.current && job.current === event.payload.request_id) setProgress(event.payload);
      });
      if (!mounted.current) return;
      const result = paths
        ? await libraryInvoke<ImportResult>("library_import_files", { paths, requestId })
        : await libraryInvoke<ImportResult>("library_import_folder", { path, recursive: root?.recursive ?? recursive, requestId });
      if (!result?.persisted) throw new Error("后端未确认导入提交");
      // A successful disk commit must refresh the persistent player's lyrics,
      // even if this panel has since closed. Failure/cancellation never does.
      player.remapLocalTracks(result.remapped_ids ?? {});
      window.dispatchEvent(new Event("wb-playlists-changed"));
      void player.refreshLocalLyrics();
      void player.refreshCover();
      if (mounted.current) {
        // Prevent an older list response from replacing the committed snapshot.
        readGeneration.current++;
        const refreshed = await refresh();
        if (!mounted.current) return;
        const summary = result.added_count === undefined ? `${result.track_count} 首`
          : `新增 ${result.added_count} 首，更新 ${result.updated_count} 首，跳过重复 ${result.duplicate_count} 首`;
        const message = `${result.deduplicated_count ? `已自动跳过 ${result.deduplicated_count} 首低音质/重复歌曲。` : ""}导入完成：${summary}${result.skipped_count ? `，跳过 ${result.skipped_count} 个不支持的文件` : ""}${refreshed ? "" : "，列表刷新失败，请重试"}`;
        setNotice([message, ...(result.warnings ?? [])].join("\n"));
        showToast?.(result.warnings?.length
          ? [...(result.deduplicated_count ? [message] : []), ...result.warnings].join("\n") : message);
        if (result.cover_warning_count) setError(`${result.cover_warning_count} 张封面无法使用，已尝试其他封面或使用默认黑胶；音乐导入成功。`);
        if (result.duplicate_count > 0) setDuplicates(result.duplicate_count);
      }
    } catch (cause) {
      if (!(cause instanceof RequestCancelled)) showError("导入失败：" + String(cause));
    } finally {
      unlisten?.(); job.current = null; operation.current = false;
      if (mounted.current) { setBusy(false); setProgress(null); }
    }
  };
  const importRef = useRef(importFolder); importRef.current = importFolder;
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let disposed = false, unlisten: UnlistenFn | undefined;
    void import("@tauri-apps/api/webview").then(async ({ getCurrentWebview }) => {
      const stop = await getCurrentWebview().onDragDropEvent(event => {
        if (event.payload.type !== "drop" || !mounted.current) return;
        if (operation.current) { showToast?.("正在导入，请完成后再拖入歌曲"); return; }
        if (event.payload.paths.length) void importRef.current(undefined, event.payload.paths);
      });
      if (disposed) stop(); else unlisten = stop;
    }).catch(() => { if (!disposed) showToast?.("拖拽导入暂不可用，请点击“导入歌曲”"); });
    return () => { disposed = true; unlisten?.(); };
  }, [showToast]);
  const remove = async (kind: "track" | "root", id: string) => {
    if (operation.current) return;
    operation.current = true; setBusy(true); setError("");
    try {
      await libraryInvoke(kind === "track" ? "library_remove_track" : "library_remove_root", kind === "track" ? { trackId: id } : { rootId: id });
      if (kind === "track") {
        player.removeLocalTrack(id);
        window.dispatchEvent(new Event("wb-playlists-changed"));
      }
      if (mounted.current) {
        readGeneration.current++;
        setSnapshot(current => kind === "track" ? { ...current, tracks: current.tracks.filter(track => track.id !== id) }
          : { ...current, roots: current.roots.filter(root => root.id !== id) });
        await refresh();
        showToast?.(kind === "track" ? "已从曲库移除，硬盘文件保留" : "目录已移除，曲目与硬盘文件保留");
      }
    } catch (cause) { showError("移除失败：" + String(cause)); }
    finally { operation.current = false; if (mounted.current) setBusy(false); }
  };
  const reveal = async (id: string) => {
    try { await libraryInvoke("library_reveal_track", { trackId: id }); }
    catch (cause) { showError("定位文件失败：" + String(cause)); }
  };
  const saveMetadata = async (id: string, metadata: LibraryMetadata) => {
    if (operation.current) throw new Error("曲库正在处理其他操作，请稍后重试");
    operation.current = true; setBusy(true);
    try {
      const { coverToken, ...fields } = metadata;
      const updated = await libraryInvoke<LibraryTrack>("library_update_metadata", { trackId: id, metadata: fields, ...(coverToken ? { coverToken } : {}) });
      // The commit still applies to the persistent player after panel unmount.
      player.updateLocalTrackMetadata(libraryTrack(updated));
      if (mounted.current) {
        readGeneration.current++; setLoading(false);
        setSnapshot(current => ({ ...current, tracks: current.tracks.map(track => track.id === id ? updated : track) }));
        showToast?.("歌曲信息已保存");
      }
    } finally { operation.current = false; if (mounted.current) setBusy(false); }
  };
  const cancel = async () => {
    if (!job.current) return;
    try { await libraryInvoke("library_cancel_scan", { requestId: job.current }); }
    catch (cause) { showError(String(cause)); }
  };
  const searchIndex = useMemo(() => snapshot.tracks.map(indexLibraryTrack), [snapshot.tracks]);
  const sortedIndex = useMemo(() => sortByTitle(searchIndex, item => item.track.title, descending), [searchIndex, descending]);
  const filtered = useMemo(() => {
    return sortedIndex.filter(libraryQuery(query)).map(item => item.track);
  }, [sortedIndex, query]);
  const pages = Math.max(1, Math.ceil(filtered.length / 100));
  const currentPage = Math.min(page, pages - 1);
  useEffect(() => { if (trackList.current) trackList.current.scrollTop = 0; }, [currentPage, query, descending]);
  const tracks = filtered.slice(currentPage * 100, (currentPage + 1) * 100);
  const selected = snapshot.tracks.filter(track => checked.has(track.id));
  const selectedSongs = filtered.filter(track => checked.has(track.id) && track.availability === "available");
  const availableSelection = selected.some(track => track.availability === "available");
  const picked = () => {
    const visibleIds = new Set(selectedSongs.map(track => track.id));
    return [...selectedSongs, ...selected.filter(track => !visibleIds.has(track.id) && track.availability === "available")].map(track => toSong(libraryTrack(track)));
  };
  const checkTracks = (ids: string[], value: boolean) => setChecked(previous => {
    const next = new Set(previous);
    for (const id of ids) { if (value) next.add(id); else next.delete(id); }
    return next;
  });
  const removeSelected = async () => {
    if (operation.current || !selected.length) return;
    const ids = selected.map(track => track.id);
    const removed = new Set(ids);
    operation.current = true; setBusy(true); setError("");
    try {
      await libraryInvoke("library_remove_tracks", { trackIds: ids });
      player.removeLocalTracks(ids);
      window.dispatchEvent(new Event("wb-playlists-changed"));
      if (mounted.current) {
        readGeneration.current++;
        setSnapshot(current => ({ ...current, tracks: current.tracks.filter(track => !removed.has(track.id)) }));
        setChecked(new Set()); setRemovingBatch(false);
        await refresh();
        showToast?.("已从曲库移除 " + ids.length + " 首，硬盘文件保留");
      }
    } catch (cause) { showError("移除失败：" + String(cause)); }
    finally { operation.current = false; if (mounted.current) setBusy(false); }
  };
  const play = (id: string) => {
    const songs = filtered.filter(track => track.availability === "available").map(track => toSong(libraryTrack(track)));
    const index = songs.findIndex(song => song.id === id);
    if (index >= 0) void player.setQueue(songs, index);
  };
  if (!active) return null;
  return <section className="mp-library" aria-label="本地曲库管理">
    <div className="mp-library-actions">
      <strong>本地曲库 · {snapshot.tracks.length} 首</strong>
      <button disabled={busy} onClick={() => void importFolder(undefined, [])}>导入歌曲</button>
      <button disabled={busy} onClick={() => void importFolder()}>导入文件夹</button>
      <label><input type="checkbox" checked={recursive} disabled={busy} onChange={event => setRecursive(event.target.checked)} />包含子目录</label>
      <button disabled={busy || loading} onClick={() => void refresh()}>刷新</button>
      <button disabled={busy || !snapshot.tracks.length} aria-pressed={batch} onClick={() => { setBatch(!batch); setChecked(new Set()); }}>{batch ? "退出批量" : "批量操作"}</button>
      {busy && <button disabled={!job.current} onClick={() => void cancel()}>取消导入</button>}
      <input aria-label="搜索本地曲库" placeholder="搜索本地曲库" value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    {error && <div className="mp-error" role="alert">{error}</div>}
    {batch && <div className="music-batch-actions mp-playlist-actions" role="group" aria-label="曲库批量操作">
      <label className="music-batch-toggle"><input type="checkbox" disabled={busy || !tracks.length} checked={tracks.length > 0 && tracks.every(track => checked.has(track.id))}
        onChange={event => checkTracks(tracks.map(track => track.id), event.target.checked)} />全选本页</label>
      <span>已选 {selected.length} 首</span>
      <button disabled={busy || !availableSelection} onClick={() => { void player.setQueue(picked(), 0); }}>播放所选</button>
      <button disabled={busy || !availableSelection} onClick={() => setSaving(true)}>添加到歌单</button>
      <button disabled={busy || !availableSelection} onClick={() => { player.addToCombinedQueue(picked()); showToast?.("已加入综合队列"); }}>加入综合队列</button>
      <button disabled={busy || !selected.length} onClick={() => setRemovingBatch(true)}>批量移除</button>
    </div>}
    {notice && <p className="mp-lyric-hint" role="status" style={{ whiteSpace: "pre-line" }}>{notice}</p>}
    {busy && <div role="status">{progress ? `${progress.phase === "scanning" ? "扫描文件" : progress.phase === "metadata" ? "读取标签" : "合并曲库"}：${progress.completed}${progress.total ? ` / ${progress.total}` : ""}` : "准备导入…"}</div>}
    <div className="mp-library-foldbar">
      <button className="mp-library-fold" aria-expanded={rootsOpen} aria-controls="music-library-folders" onClick={() => setRootsOpen(open => !open)}>
        <span>已导入 {snapshot.roots.length} 个文件夹</span><span aria-hidden="true">{rootsOpen ? "▴" : "▾"}</span>
      </button>
      <span className="mp-library-import-hint">支持多选或拖入 MP3 / FLAC / OGG</span>
    </div>
    <div id="music-library-folders" className="mp-library-roots" hidden={!rootsOpen}>{snapshot.roots.map(root => <div className="mp-library-root" key={root.id}>
      <span title={root.canonical_path}>{root.canonical_path}（{root.track_count} 首）</span>
      <button disabled={busy} onClick={() => void importFolder(root)}>重新扫描</button>
      <button disabled={busy} onClick={() => void remove("root", root.id)}>移除目录</button>
    </div>)}</div>
    <div className="mp-library-columns"><button aria-label="按歌曲标题排序" onClick={() => { setDescending(!descending); setPage(0); }}>歌曲 {descending ? "↓" : "↑"}</button><span>歌手</span><span>时长</span><span>状态</span><span>操作</span></div>
    <div ref={trackList} className="mp-library-tracks" role="region" aria-label="曲库歌曲列表" tabIndex={0}>{tracks.map(track => <div className={"mp-library-track" + (currentId === track.id ? " is-current" : "")} aria-current={currentId === track.id ? "true" : undefined} key={track.id} onContextMenu={event=>requestAddToPlaylist(event,toSong(libraryTrack(track)), () => { void remove("track", track.id); })} onDoubleClick={() => { if (!batch) play(track.id); }}>
      <div className="music-library-title-group">{batch && <input type="checkbox" aria-label={"选择 " + track.title} checked={checked.has(track.id)} disabled={busy} onChange={event => checkTracks([track.id], event.target.checked)} />}
      <button className="mp-library-title" disabled={track.availability !== "available"} onClick={() => play(track.id)} title={track.canonical_path}><TrackArtwork song={toSong(libraryTrack(track))} revision={track.cover_key ?? ""} /><span>{track.title}</span></button></div>
      <span className="mp-library-artist" title={track.artists.join(" / ")}>{track.artists.join(" / ") || "未知作者"}</span>
      <span>{track.duration_ms === null ? "—" : fmtTime(track.duration_ms / 1000)}</span>
      <span className={failures[track.id] || track.availability !== "available" ? "local-track-error" : ""}>{track.availability === "missing" ? "文件缺失" : track.availability === "unreadable" ? "无法读取" : failures[track.id] ? "损坏/无法播放" : track.lyric_path ? "LRC" : "本地"}</span>
      <div className="mp-library-track-actions" onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
        <button disabled={busy} onClick={() => void reveal(track.id)} title="在文件夹中打开" aria-label={`在文件夹中打开${track.title}`}>定位</button>
        <button disabled={busy} onClick={() => setEditing(track)} aria-label={`编辑歌曲信息${track.title}`}>详情/编辑</button>
        <button disabled={busy} onClick={() => void remove("track", track.id)} title="从曲库移除，保留原文件" aria-label={`从曲库移除${track.title}`}>移除</button>
      </div>
    </div>)}</div>
    {!loading && !snapshot.tracks.length && <div className="mp-lyric-empty">导入歌曲或音乐文件夹后，重启仍可使用曲库。</div>}
    {!loading && snapshot.tracks.length > 0 && !filtered.length && <div className="mp-lyric-empty">没有匹配的歌曲，试试其他歌名或歌手。</div>}
    {loading && <div role="status">正在读取曲库…</div>}
    <div className="mp-library-pagination"><span>{query ? `找到 ${filtered.length} 首` : `共 ${snapshot.tracks.length} 首`}</span>{pages > 1 && <><button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>上一页</button><span>{currentPage + 1} / {pages}</span><button disabled={currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)}>下一页</button></>}</div>
    {saving && <SaveSongsDialog songs={picked()} onClose={() => setSaving(false)} onSaved={result => showToast?.("已添加 " + result.added + " 首")} />}
    {removingBatch && <LibraryDialog title="批量移除曲库歌曲" locked={busy} onClose={() => setRemovingBatch(false)}>
      <p>从曲库移除已选的 {selected.length} 首歌曲，保留硬盘上的原文件。</p>
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions">
        <button className="btn btn-soft" disabled={busy} onClick={() => setRemovingBatch(false)}>取消</button>
        <button className="btn btn-primary" disabled={busy || !selected.length} onClick={() => void removeSelected()}>确认移除</button>
      </div>
    </LibraryDialog>}
    {editing && <LibraryMetadataEditor key={editing.id} track={editing} onSave={metadata => saveMetadata(editing.id, metadata)} onClose={() => setEditing(null)} />}
    {duplicates > 0 && <LibraryDialog title="导入完成" onClose={() => setDuplicates(0)}>
      <p>检测到 {duplicates} 首重复歌曲，已自动跳过</p>
      <div className="modal-actions"><button className="btn btn-primary" onClick={() => setDuplicates(0)}>知道了</button></div>
    </LibraryDialog>}
  </section>;
}
