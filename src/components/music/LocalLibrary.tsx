import { indexLibraryTrack, libraryQuery } from "../../lib/music/librarySearch";
import {
  loadSortMode,
  reorderArray,
  saveSortMode,
  sortMusicItems,
  type BatchMoveDirection,
  type MusicSortMode,
} from "../../lib/music/sort";
import {
  applyLibraryCustomOrder,
  remapFavoriteIds,
  favoriteKey,
  moveLibraryOrder,
  saveLibraryOrder,
  toggleMusicFavorite,
  useLibraryOrder,
  useMusicFavorites,
  usePlayCounts,
  useRecentPlays,
} from "../../lib/music/favorites";
import { TrackArtwork } from "./TrackArtwork";
import { MusicRemovalDialog } from "./MusicRemovalDialog";
import { MusicSortPopover } from "./MusicSortPopover";
import { Icon } from "../../lib/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { RequestCancelled } from "../../lib/requests";
import { player, fmtTime } from "../../lib/player";
import { toSong } from "../../lib/music/bridge";
import { libraryInvoke, libraryTrack, listLibrary, type ImportProgress, type ImportResult, type LibraryRoot, type LibrarySnapshot, type LibraryTrack } from "../../lib/music/library";
import { LibraryDialog, LibraryMetadataEditor, type LibraryMetadata, type TrackInfo } from "./LibraryDialog";
import { requestAddToPlaylist } from "../../lib/music/playlists";
import { SaveSongsDialog } from "./PlaylistContextMenu";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { usePointerReorder } from "../../hooks/usePointerReorder";
import type { Song } from "../../lib/music/types";

type LibraryFilter = "all" | "recent" | "favorites";

export function LocalLibrary({ active, showToast }: { active: boolean; showToast?: (message: string) => void }) {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot>({ roots: [], tracks: [] });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [recursive, setRecursive] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [sortMode, setSortModeState] = useState<MusicSortMode>(() => loadSortMode("library", "default"));
  const setSortMode = (next: MusicSortMode) => {
    setSortModeState(next);
    saveSortMode("library", next);
  };
  const descending = sortMode === "title-desc";
  const favorites = useMusicFavorites();
  const favSet = useMemo(() => new Set(favorites.map(f => f.key)), [favorites]);
  const playCounts = usePlayCounts();
  const recentPlays = useRecentPlays();
  const recentLocalOrder = useMemo(() => {
    const map = new Map<string, number>();
    recentPlays.forEach((entry, idx) => {
      if (entry.song.source === "local" && !map.has(entry.song.id)) map.set(entry.song.id, idx);
    });
    return map;
  }, [recentPlays]);
  const savedOrder = useLibraryOrder();
  const failures = usePlayerValue(() => player.localFailures);
  const [page, setPage] = useState(0);
  const [rootsOpen, setRootsOpen] = useState(false);
  const trackList = useRef<HTMLDivElement | null>(null);
  const currentId = usePlayerValue(() => player.song?.source === "local" ? player.song.id : null);
  const [editing, setEditing] = useState<LibraryTrack | null>(null);
  const [duplicates, setDuplicates] = useState(0);
  const [batch, setBatch] = useState(false);
  const [checked, setChecked] = useState(new Set<string>());
  const [savingSongs, setSavingSongs] = useState<Song[] | null>(null);
  const [removingBatch, setRemovingBatch] = useState(false);
  const [notice, setNotice] = useState("");
  const [rowMenu, setRowMenu] = useState<{ track: LibraryTrack; song: Song; index: number; left: number; top: number } | null>(null);
  const mounted = useRef(false), operation = useRef(false), readGeneration = useRef(0);
  const job = useRef<string | null>(null);

  const showError = (message: string) => { if (mounted.current) { setError(message); showToast?.(message); } };
  const refresh = useCallback(async () => {
    const generation = ++readGeneration.current;
    setLoading(true);
    try {
      const value = await listLibrary();
      window.dispatchEvent(new Event("wb-library-changed"));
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
  useEffect(() => { if (!active) { setEditing(null); setDuplicates(0); setSavingSongs(null); setRemovingBatch(false); setRowMenu(null); } }, [active]);
  useEffect(() => { setPage(0); }, [query, filter]);
  useEffect(() => {
    if (!rowMenu) return;
    const close = () => setRowMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", close, true);
    };
  }, [rowMenu]);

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
      player.remapLocalTracks(result.remapped_ids ?? {});
      remapFavoriteIds(result.remapped_ids ?? {});
      window.dispatchEvent(new Event("wb-playlists-changed"));
      void player.refreshLocalLyrics();
      void player.refreshCover();
      if (mounted.current) {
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

  // 手动序基线：未保存的新歌排最前，已保存的手动序紧随其后
  const manualTracks = useMemo(() => applyLibraryCustomOrder(snapshot.tracks, savedOrder), [snapshot.tracks, savedOrder]);
  const manualTrackIds = useMemo(() => manualTracks.map(t => t.id), [manualTracks]);
  const favLocalCount = useMemo(() => snapshot.tracks.filter(t => favSet.has(`local:${t.id}`)).length, [snapshot.tracks, favSet]);
  const recentLocalCount = useMemo(() => snapshot.tracks.filter(t => recentLocalOrder.has(t.id)).length, [snapshot.tracks, recentLocalOrder]);

  const filterMatched = useMemo(() => {
    if (filter === "favorites") return manualTracks.filter(t => favSet.has(`local:${t.id}`));
    if (filter === "recent") {
      return manualTracks
        .filter(t => recentLocalOrder.has(t.id))
        .sort((a, b) => (recentLocalOrder.get(a.id) ?? 9999) - (recentLocalOrder.get(b.id) ?? 9999));
    }
    return manualTracks;
  }, [manualTracks, filter, favSet, recentLocalOrder]);

  const searchIndex = useMemo(() => filterMatched.map(indexLibraryTrack), [filterMatched]);
  const sortedIndex = useMemo(
    () =>
      filter === "recent" && sortMode === "default"
        ? searchIndex
        : sortMusicItems(searchIndex, sortMode, {
            title: item => item.track.title,
            artist: item => item.track.artists.join(" / "),
            durationMs: item => item.track.duration_ms ?? 0,
            playCount: item => playCounts[`local:${item.track.id}`] ?? 0,
            addedAt: item => item.track.added_at ?? 0,
          }),
    [searchIndex, filter, sortMode, playCounts],
  );
  const filtered = useMemo(() => sortedIndex.filter(libraryQuery(query)).map(item => item.track), [sortedIndex, query]);
  const pages = Math.max(1, Math.ceil(filtered.length / 100));
  const currentPage = Math.min(page, pages - 1);
  useEffect(() => { if (trackList.current) trackList.current.scrollTop = 0; }, [currentPage, query, sortMode, filter]);
  const tracks = filtered.slice(currentPage * 100, (currentPage + 1) * 100);
  const selected = snapshot.tracks.filter(track => checked.has(track.id));
  const selectedSongs = filtered.filter(track => checked.has(track.id) && track.availability === "available");
  const availableSelection = selected.some(track => track.availability === "available");
  const canManualReorder = filter === "all" && !query.trim() && snapshot.tracks.length > 1;
  const isManualSort = sortMode === "default";
  const canDragRows = canManualReorder && isManualSort && !busy && !loading;

  const picked = () => {
    const visibleIds = new Set(selectedSongs.map(track => track.id));
    return [...selectedSongs, ...selected.filter(track => !visibleIds.has(track.id) && track.availability === "available")].map(track => toSong(libraryTrack(track)));
  };
  const checkTracks = (ids: string[], value: boolean) => setChecked(previous => {
    const next = new Set(previous);
    for (const id of ids) { if (value) next.add(id); else next.delete(id); }
    return next;
  });
  const [reread, setReread] = useState<LibraryTrack[]>([]);
  const [preserve, setPreserve] = useState(true);
  const [reading, setReading] = useState("");
  const [report, setReport] = useState("");
  const stopReading = useRef(false);
  const openRead = (rows: LibraryTrack[]) => {
    setPreserve(true); setReport(""); setReread(rows);
  };
  const refreshTags = async () => {
    if (operation.current) return;
    operation.current = true; stopReading.current = false; setBusy(true); setReport("");
    let updated = 0, lyrics = 0, kept = 0;
    const failures: string[] = [];
    try {
      for (const track of reread) {
        if (!mounted.current || stopReading.current) break;
        setReading(`正在读取 ${updated + failures.length + 1}/${reread.length}`);
        try {
          const info = await libraryInvoke<TrackInfo>("library_read_tags", { trackId: track.id, apply: true, keepEdits: preserve });
          player.updateLocalTrackMetadata(libraryTrack(info.track));
          if (info.embedded || info.sidecar) lyrics++;
          if (info.manual) kept++;
          updated++;
        } catch (cause) { failures.push(track.title + "（" + String(cause) + "）"); }
      }
      if (updated) {
        window.dispatchEvent(new Event("wb-playlists-changed"));
        if (player.song?.source === "local" && reread.some(row => row.id === player.song?.id)) void player.refreshLocalLyrics(true);
        if (mounted.current) await refresh();
      }
      if (mounted.current) setReport(`更新 ${updated} 首，发现歌词 ${lyrics} 首，保留手动标签 ${kept} 首，失败 ${failures.length} 首，未处理 ${reread.length - updated - failures.length} 首。` + failures.slice(0, 3).join("、"));
    } finally {
      operation.current = false;
      if (mounted.current) { setReading(""); setBusy(false); }
    }
  };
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
  const handleMoveLibrary = (targetIds: ReadonlySet<string>, direction: BatchMoveDirection, switchToManual = false) => {
    if (!targetIds.size) return;
    if (switchToManual && !isManualSort) {
      setSortMode("default");
    }
    moveLibraryOrder(manualTrackIds, targetIds, direction);
    if (switchToManual && !isManualSort) showToast?.("已切回手动排序并置顶");
  };
  const handleDropRow = (fromLocalIdx: number, toLocalIdx: number) => {
    if (!canDragRows || fromLocalIdx === toLocalIdx) return;
    const offset = currentPage * 100;
    const nextIds = reorderArray(manualTrackIds, offset + fromLocalIdx, offset + toLocalIdx);
    saveLibraryOrder(nextIds);
  };
  const { dragIndex, overIndex, onRowPointerDown, onHandlePointerDown, onClickCapture, onDoubleClickCapture } = usePointerReorder({
    listRef: trackList,
    enabled: canDragRows,
    onReorder: (fromIndex, toIndex) => handleDropRow(fromIndex, toIndex),
  });
  const openRowMenu = (e: React.MouseEvent<HTMLButtonElement>, track: LibraryTrack, song: Song, index: number) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuW = 192;
    const menuH = 315;
    const left = Math.max(8, Math.min(rect.right - menuW, window.innerWidth - menuW - 8));
    const top = rect.bottom + 6 + menuH <= window.innerHeight - 8 ? rect.bottom + 6 : Math.max(8, rect.top - menuH - 6);
    setRowMenu({ track, song, index, left, top });
  };

  if (!active) return null;
  return <section className="mp-library" aria-label="本地曲库管理">
    <div className="mp-library-actions">
      <strong>本地曲库 · {snapshot.tracks.length} 首</strong>
      <div className="mp-library-filter-chips" role="tablist" aria-label="曲库筛选">
        <button type="button" role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>全部</button>
        <button type="button" role="tab" aria-selected={filter === "recent"} onClick={() => setFilter("recent")}>
          最近播放{recentLocalCount > 0 ? ` (${recentLocalCount})` : ""}
        </button>
        <button type="button" role="tab" aria-selected={filter === "favorites"} onClick={() => setFilter("favorites")}>
          收藏{favLocalCount > 0 ? ` (${favLocalCount})` : ""}
        </button>
      </div>
      <button disabled={busy} onClick={() => void importFolder(undefined, [])}>导入歌曲</button>
      <button disabled={busy} onClick={() => void importFolder()}>导入文件夹</button>
      <label className="mp-lib-check"><input type="checkbox" checked={recursive} disabled={busy} onChange={event => setRecursive(event.target.checked)} />包含子目录</label>
      <button disabled={busy || loading} onClick={() => void refresh()}>刷新</button>
      <button disabled={busy || !snapshot.tracks.length} aria-pressed={batch} onClick={() => { setBatch(!batch); setChecked(new Set()); }}>
        {batch ? "退出批量" : "批量操作"}
      </button>
      {canManualReorder && (
        <button
          type="button"
          className={isManualSort ? "is-active-tool" : undefined}
          disabled={busy}
          aria-pressed={isManualSort}
          title="切回手动排序并进入拖动调序模式"
          onClick={() => {
            setFilter("all");
            setQuery("");
            if (!isManualSort) setSortMode("default");
            setBatch(true);
            setChecked(new Set());
          }}
        >
          <Icon name="grip" size={13} />自定义排序
        </button>
      )}
      <MusicSortPopover
        mode={sortMode}
        compact
        disabled={busy || !snapshot.tracks.length}
        showEditManual={canManualReorder}
        ariaLabel="曲库排序方式"
        onSelect={mode => { setSortMode(mode); setPage(0); }}
        onEditManual={() => {
          setFilter("all");
          setQuery("");
          if (!isManualSort) setSortMode("default");
          setBatch(true);
          setChecked(new Set());
        }}
      />
      <details className="mp-library-settings-menu">
        <summary title="曲库总设置" aria-label="曲库设置"><Icon name="gear" size={13} /><span>曲库设置</span></summary>
        <div className="mp-library-settings-pop">
          <button type="button" disabled={busy} onClick={() => setRootsOpen(open => !open)}>{rootsOpen ? "收起导入目录" : "管理导入目录"}</button>
          <button type="button" disabled={busy} onClick={() => void importFolder(undefined, [])}>导入歌曲文件</button>
          <button type="button" disabled={busy} onClick={() => void importFolder()}>导入音乐文件夹</button>
          <button type="button" disabled={busy || loading} onClick={() => void refresh()}>刷新曲库</button>
          {canManualReorder && (
            <button type="button" disabled={busy} onClick={() => { setFilter("all"); setQuery(""); setSortMode("default"); setBatch(true); setChecked(new Set()); }}>
              进入拖动排序
            </button>
          )}
          {savedOrder.length > 0 && (
            <button type="button" disabled={busy} onClick={() => { saveLibraryOrder([]); showToast?.("已恢复默认导入顺序"); }}>
              重置自定义顺序
            </button>
          )}
        </div>
      </details>
      {busy && <button disabled={!job.current} onClick={() => void cancel()}>取消导入</button>}
      <input aria-label="搜索本地曲库" placeholder="搜索本地曲库" value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    {error && <div className="mp-error" role="alert">{error}</div>}
    {batch && <div className="music-batch-actions mp-playlist-actions" role="group" aria-label="曲库批量操作">
      <label className="music-batch-toggle"><input type="checkbox" disabled={busy || !tracks.length} checked={tracks.length > 0 && tracks.every(track => checked.has(track.id))}
        onChange={event => checkTracks(tracks.map(track => track.id), event.target.checked)} />全选本页</label>
      <span className="mp-batch-count">已选 {selected.length} 首</span>
      <button type="button" disabled={busy || !selected.length} onClick={() => openRead(selected)}>重读标签和歌词</button>
      <button type="button" disabled={busy || !availableSelection} onClick={() => { void player.setQueue(picked(), 0); }}>播放所选</button>
      <button type="button" disabled={busy || !availableSelection} onClick={() => { const songs = picked(); player.insertOneShot(songs); showToast?.(`已一次性插播 ${songs.length} 首歌曲（播完自动出队）`); setBatch(false); setChecked(new Set()); }}>一次性插播</button>
      <button type="button" disabled={busy || !availableSelection} onClick={() => setSavingSongs(picked())}>添加到歌单</button>
      <button type="button" disabled={busy || !availableSelection} onClick={() => { const songs = picked(); const added = player.addToCombinedQueue(songs); showToast?.(`综合队列新增 ${added} 首，跳过重复 ${songs.length - added} 首`); }}>加入综合队列</button>
      {canManualReorder && isManualSort ? (
        <>
          <button type="button" disabled={busy || !selected.length} onClick={() => handleMoveLibrary(checked, "top")}>置顶</button>
          <button type="button" disabled={busy || !selected.length} onClick={() => handleMoveLibrary(checked, "up")}>上移</button>
          <button type="button" disabled={busy || !selected.length} onClick={() => handleMoveLibrary(checked, "down")}>下移</button>
          <button type="button" disabled={busy || !selected.length} onClick={() => handleMoveLibrary(checked, "bottom")}>置底</button>
        </>
      ) : canManualReorder ? (
        <button type="button" disabled={busy} onClick={() => setSortMode("default")}>切为手动序</button>
      ) : null}
      <button type="button" className="is-danger" disabled={busy || !selected.length} onClick={() => setRemovingBatch(true)}>批量移除</button>
    </div>}
    {notice && <p className="mp-lyric-hint" role="status" style={{ whiteSpace: "pre-line" }}>{notice}</p>}
    {busy && <div role="status">{progress ? `${progress.phase === "scanning" ? "扫描文件" : progress.phase === "metadata" ? "读取标签" : "合并曲库"}：${progress.completed}${progress.total ? ` / ${progress.total}` : ""}` : "准备导入…"}</div>}
    <div className="mp-library-foldbar">
      <button className="mp-library-fold" aria-expanded={rootsOpen} aria-controls="music-library-folders" onClick={() => setRootsOpen(open => !open)}>
        <span>已导入 {snapshot.roots.length} 个文件夹</span><span aria-hidden="true">{rootsOpen ? "▴" : "▾"}</span>
      </button>
      <span className="mp-library-import-hint">
        {canDragRows ? "按住行或手柄上下拖动即可自定义顺序" : "支持多选或拖入 MP3 / FLAC / OGG"}
      </span>
    </div>
    <div id="music-library-folders" className="mp-library-roots" hidden={!rootsOpen}>{snapshot.roots.map(root => <div className="mp-library-root" key={root.id}>
      <span title={root.canonical_path}>{root.canonical_path}（{root.track_count} 首）</span>
      <button disabled={busy} onClick={() => void importFolder(root)}>重新扫描</button>
      <button disabled={busy} onClick={() => void remove("root", root.id)}>移除目录</button>
    </div>)}</div>
    <div className="mp-library-columns">
      <button aria-label="按歌曲标题排序" onClick={() => { setSortMode(descending ? "default" : sortMode === "title-asc" ? "title-desc" : "title-asc"); setPage(0); }}>
        歌曲 {sortMode === "title-desc" ? "↓" : sortMode === "title-asc" ? "↑" : ""}
      </button>
      <span>歌手</span>
      <span>时长</span>
      <span>状态</span>
      <span>操作</span>
    </div>
    <div
      ref={trackList}
      className="mp-library-tracks"
      role="region"
      aria-label="曲库歌曲列表"
      tabIndex={0}
      onClickCapture={onClickCapture}
      onDoubleClickCapture={onDoubleClickCapture}
    >{tracks.map((track, idx) => {
      const song = toSong(libraryTrack(track));
      const liked = favSet.has(favoriteKey(song));
      return (
        <div
          className={
            "mp-library-track" +
            (currentId === track.id ? " is-current" : "") +
            (overIndex === idx ? " drag-over" : "") +
            (dragIndex === idx ? " is-dragging" : "")
          }
          data-source="local"
          data-reorder-index={idx}
          aria-current={currentId === track.id ? "true" : undefined}
          key={track.id}
          onPointerDown={canDragRows ? (e) => onRowPointerDown(idx, e) : undefined}
          onContextMenu={event => requestAddToPlaylist(event, song, () => { void remove("track", track.id); })}
          onDoubleClick={() => { if (!batch) play(track.id); }}
        >
          <div className="music-library-title-group">
            {batch && <input type="checkbox" aria-label={"选择 " + track.title} checked={checked.has(track.id)} disabled={busy} onChange={event => checkTracks([track.id], event.target.checked)} />}
            {canDragRows && <span
              className="mp-lib-grip"
              title="拖动调整顺序"
              aria-hidden="true"
              onPointerDown={e => { e.stopPropagation(); onHandlePointerDown(idx, e); }}
            ><Icon name="grip" size={13} /></span>}
            <button className="mp-library-title" disabled={track.availability !== "available"} onClick={() => play(track.id)} title={track.canonical_path}>
              <TrackArtwork song={song} revision={track.cover_key ?? ""} />
              <span>{track.title}</span>
            </button>
          </div>
          <span className="mp-library-artist" title={track.artists.join(" / ")}>{track.artists.join(" / ") || "未知作者"}</span>
          <span>{track.duration_ms === null ? "—" : fmtTime(track.duration_ms / 1000)}</span>
          <span className={failures[track.id] || track.availability !== "available" ? "local-track-error" : ""}>
            {track.availability === "missing" ? "文件缺失" : track.availability === "unreadable" ? "无法读取" : failures[track.id] ? "损坏/无法播放" : track.lyric_path ? "LRC" : "本地"}
          </span>
          <div className="mp-library-track-actions" onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
            <button type="button" className={"mp-fav-btn mp-fav-sm" + (liked ? " is-liked" : "")} data-source="local" aria-pressed={liked} disabled={busy}
              title={liked ? "取消收藏" : "收藏到综合收藏"} aria-label={liked ? `取消收藏${track.title}` : `收藏${track.title}`}
              onClick={() => { const next = toggleMusicFavorite(song); showToast?.(next ? `已收藏《${track.title}》到综合收藏` : `已取消收藏《${track.title}》`); }}>
              <Icon name="heart" size={14} />
            </button>
            <button type="button" className="mp-lib-icon-btn" disabled={busy || track.availability !== "available"} title="一次性插播（播完自动出队）" aria-label={`一次性插播${track.title}`}
              onClick={() => { player.insertOneShot([song]); showToast?.(`已一次性插播《${track.title}》（播完自动出队）`); }}>
              <Icon name="list-plus" size={14} />
            </button>
            <button type="button" className="mp-lib-icon-btn" disabled={busy || track.availability !== "available"} title="快捷添加到歌单" aria-label={`快捷添加${track.title}到歌单`}
              onClick={() => setSavingSongs([song])}>
              <Icon name="plus" size={14} />
            </button>
            <button disabled={busy} onClick={() => setEditing(track)} aria-label={`编辑歌曲信息${track.title}`}>详情/编辑</button>
            <button disabled={busy} onClick={() => void remove("track", track.id)} title="从曲库移除，保留原文件" aria-label={`从曲库移除${track.title}`}>移除</button>
            <button type="button" className="mp-lib-icon-btn" disabled={busy} title="更多操作（置顶 / 排序 / 定位）" aria-label={`更多操作${track.title}`}
              onClick={e => openRowMenu(e, track, song, currentPage * 100 + idx)}>
              <Icon name="more-v" size={14} />
            </button>
          </div>
        </div>
      );
    })}</div>
    {!loading && !snapshot.tracks.length && <div className="mp-lyric-empty">导入歌曲或音乐文件夹后，重启仍可使用曲库。</div>}
    {!loading && snapshot.tracks.length > 0 && !filtered.length && (
      <div className="mp-lyric-empty">
        {query ? "没有匹配的歌曲，试试其他歌名或歌手。" : filter === "recent" ? "暂无最近播放记录，先听几首本地歌曲吧。" : "还没有收藏的本地歌曲，点击爱心即可收藏。"}
      </div>
    )}
    {loading && <div role="status">正在读取曲库…</div>}
    <div className="mp-library-pagination"><span>{query || filter !== "all" ? `找到 ${filtered.length} 首` : `共 ${snapshot.tracks.length} 首`}</span>{pages > 1 && <><button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>上一页</button><span>{currentPage + 1} / {pages}</span><button disabled={currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)}>下一页</button></>}</div>

    {rowMenu && createPortal(
      <div role="menu" className="mp-song-menu mp-row-action-menu" style={{ left: rowMenu.left, top: rowMenu.top }} onPointerDown={e => e.stopPropagation()}>
        <button type="button" role="menuitem" disabled={rowMenu.track.availability !== "available"} onClick={() => {
          if (rowMenu.track.availability !== "available") return;
          try { player.queueTrack(rowMenu.song, "next", true); } catch { player.addToCombinedQueue([rowMenu.song]); }
          showToast?.(`已设为下一首播放：《${rowMenu.track.title}》`);
          setRowMenu(null);
        }}>
          <Icon name="next" size={14} /><span>下一首播放</span>
        </button>
        <button type="button" role="menuitem" disabled={rowMenu.track.availability !== "available"} onClick={() => {
          if (rowMenu.track.availability !== "available") return;
          const added = player.addToCurrentQueue([rowMenu.song]);
          showToast?.(added ? `已加入播放队列：《${rowMenu.track.title}》` : "当前队列已有此曲");
          setRowMenu(null);
        }}>
          <Icon name="plan" size={14} /><span>加入播放队列</span>
        </button>
        {canManualReorder && (
          <>
            <div className="mp-menu-sep" role="separator" />
            {(!isManualSort || rowMenu.index > 0) && (
              <button type="button" role="menuitem" onClick={() => { handleMoveLibrary(new Set([rowMenu.track.id]), "top", !isManualSort); setRowMenu(null); }}>
                <Icon name="arrow-up-to-line" size={14} /><span>{isManualSort ? "置顶" : "置顶（切为手动序）"}</span>
              </button>
            )}
            {isManualSort && rowMenu.index > 0 && (
              <button type="button" role="menuitem" onClick={() => { handleMoveLibrary(new Set([rowMenu.track.id]), "up"); setRowMenu(null); }}>
                <Icon name="arrow-up" size={14} /><span>上移</span>
              </button>
            )}
            {isManualSort && rowMenu.index < manualTrackIds.length - 1 && (
              <button type="button" role="menuitem" onClick={() => { handleMoveLibrary(new Set([rowMenu.track.id]), "down"); setRowMenu(null); }}>
                <Icon name="arrow-down" size={14} /><span>下移</span>
              </button>
            )}
            {isManualSort && rowMenu.index < manualTrackIds.length - 1 && (
              <button type="button" role="menuitem" onClick={() => { handleMoveLibrary(new Set([rowMenu.track.id]), "bottom"); setRowMenu(null); }}>
                <Icon name="arrow-down-to-line" size={14} /><span>置底</span>
              </button>
            )}
          </>
        )}
        <div className="mp-menu-sep" role="separator" />
        <button type="button" role="menuitem" onClick={() => { openRead([rowMenu.track]); setRowMenu(null); }}>重读标签和歌词</button>
        <button type="button" role="menuitem" onClick={() => { void reveal(rowMenu.track.id); setRowMenu(null); }}>
          <Icon name="folder-open" size={14} /><span>在文件夹中打开</span>
        </button>
      </div>,
      document.body,
    )}

    {savingSongs && (
      <SaveSongsDialog
        songs={savingSongs}
        onClose={() => setSavingSongs(null)}
        onSaved={result => {
          showToast?.("已添加 " + result.added + " 首");
          setBatch(false);
          setChecked(new Set());
        }}
      />
    )}
    {removingBatch && (
      <MusicRemovalDialog
        title="批量移除曲库歌曲"
        songs={selected.map(track => toSong(libraryTrack(track)))}
        impact="仅从应用曲库及关联本地歌单记录中移除，硬盘上的原始音频文件将完整保留。"
        busy={busy}
        error={error}
        confirmLabel="确认移除"
        onConfirm={removeSelected}
        onClose={() => setRemovingBatch(false)}
      />
    )}
    {reread.length > 0 && <LibraryDialog title="重读标签和歌词" locked={busy} onClose={() => setReread([])}>
      <p>从 {reread.length} 首原文件重新读取标签、时长、外挂与内嵌歌词。保留手动封面和歌词绑定，不改动音乐文件。</p>
      <label><input type="checkbox" disabled={busy} checked={preserve} onChange={event => setPreserve(event.target.checked)} /> 保留手动编辑的歌名、歌手和专辑</label>
      {!preserve && <p role="alert">手动编辑的标签将由文件内容覆盖。</p>}
      <p role="status">{reading || report}</p>
      <div className="modal-actions">{busy
        ? <button className="btn btn-soft" onClick={() => { stopReading.current = true; }}>处理完当前曲后停止</button>
        : <><button className="btn btn-soft" onClick={() => setReread([])}>{report ? "完成" : "取消"}</button>
          {!report && <button className="btn btn-primary" onClick={() => void refreshTags()}>确认重读</button>}</>}</div>
    </LibraryDialog>}
    {editing && <LibraryMetadataEditor key={editing.id} track={editing} onSave={metadata => saveMetadata(editing.id, metadata)} onClose={() => setEditing(null)} />}
    {duplicates > 0 && <LibraryDialog title="导入完成" onClose={() => setDuplicates(0)}>
      <p>检测到 {duplicates} 首重复歌曲，已自动跳过</p>
      <div className="modal-actions"><button className="btn btn-primary" onClick={() => setDuplicates(0)}>知道了</button></div>
    </LibraryDialog>}
  </section>;
}
