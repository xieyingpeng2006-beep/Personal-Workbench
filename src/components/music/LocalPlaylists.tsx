import { orderedPlaylist } from "../../lib/music/playlistOrder";
import { listLibrary, libraryTrack, type LibraryTrack } from "../../lib/music/library";
import { toSong } from "../../lib/music/bridge";
import { loadSortMode, moveSelectedGroupInOrder, moveSelectedIdsInOrder, saveSortMode, type BatchMoveDirection, type MusicSortMode } from "../../lib/music/sort";
import {
  COMBINED_FAVORITES_ID,
  favoriteKey,
  moveMusicFavorites,
  moveMusicFavoritesDirection,
  removeMusicFavorites,
  relinkFavorite,
  reorderMusicFavoritesByKeys,
  useMusicFavorites,
  usePlayCounts,
} from "../../lib/music/favorites";
import { PlaylistSongPicker } from "./PlaylistSongPicker";
import { TrackArtwork } from "./TrackArtwork";
import { LocalPlaylistPage } from "./LocalPlaylistPage";
import { MusicRemovalDialog } from "./MusicRemovalDialog";
import { MusicSourceIcon } from "./MusicPlatformIcon";
import { SaveSongsDialog } from "./PlaylistContextMenu";
import { Icon } from "../../lib/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import {
  playlists,
  MAX_KUGOU_COVER_LOOKUPS,
  resolveKugouCovers,
  saveKugouArtwork,
  withKugouCovers,
  type ArtworkRepair,
  type LocalPlaylist,
  type PlaylistItem,
  type PlaylistPreview,
} from "../../lib/music/playlists";
import { musicService } from "../../lib/music/service";
import { player } from "../../lib/player";
import { LibraryDialog } from "./LibraryDialog";
import type { Song, SourceId } from "../../lib/music/types";

/** Older Kugou snapshots store an empty pic; never make playback wait longer than this to repair it. */
const KUGOU_ARTWORK_BUDGET_MS = 2500;

export function LocalPlaylists({
  showToast,
  initialPlaylist,
  combined = initialPlaylist?.combined === true,
  onOpen,
  onBack,
  onOpenAccounts,
}: {
  showToast?: (message: string) => void;
  initialPlaylist?: LocalPlaylist;
  combined?: boolean;
  onOpen?: (playlist: LocalPlaylist) => void;
  onBack?: () => void;
  onOpenAccounts?: (platform: "netease" | "kugou" | "qqmusic") => void;
} = {}) {
  const [linking, setLinking] = useState<PlaylistItem | null>(null);
  const [linkQuery, setLinkQuery] = useState("");
  const [upgrade, setUpgrade] = useState(false);
  const [adding, setAdding] = useState(false);
  const [savingBatchSongs, setSavingBatchSongs] = useState<Song[] | null>(null);
  const [batch, setBatch] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [removeBatch, setRemoveBatch] = useState(false);
  const [list, setList] = useState<LocalPlaylist[]>([]),
    [selected, setSelected] = useState<LocalPlaylist | null>(
      initialPlaylist ?? null,
    ),
    [items, setItems] = useState<PlaylistItem[]>([]);
  const sortScope = selected ? `playlist:${selected.id}` : "playlist:default";
  const [sortMode, setSortModeState] = useState<MusicSortMode>(() => loadSortMode(sortScope, "default"));
  useEffect(() => {
    setSortModeState(loadSortMode(sortScope, "default"));
  }, [sortScope]);
  const setSortMode = (next: MusicSortMode) => {
    setSortModeState(next);
    saveSortMode(sortScope, next);
  };
  const sort: "saved" | "asc" | "desc" = sortMode === "title-asc" ? "asc" : sortMode === "title-desc" ? "desc" : "saved";
  const favorites = useMusicFavorites();
  const playCounts = usePlayCounts();
  const isFavPlaylist = selected?.id === COMBINED_FAVORITES_ID;
  const favSources = useMemo<SourceId[]>(() => {
    const seen = new Set<SourceId>();
    for (const entry of favorites) {
      if (entry.song.source === "netease" || entry.song.source === "kugou" || entry.song.source === "qqmusic" || entry.song.source === "local") {
        seen.add(entry.song.source);
      }
    }
    return [...seen];
  }, [favorites]);
  const combinedFavSummary: LocalPlaylist = useMemo(
    () => ({
      id: COMBINED_FAVORITES_ID,
      name: "综合收藏",
      track_count: favorites.length,
      artwork: favorites.find(entry => entry.song.pic)?.song ?? null,
      combined: true,
    }),
    [favorites],
  );
  const [library, setLibrary] = useState<Map<string, LibraryTrack> | null>(null);
  const needsLibrary = Boolean(combined || isFavPlaylist);
  useEffect(() => {
    if (!needsLibrary || !favorites.some(entry => entry.song.source === "local")) return;
    let revision = 0;
    const update = () => {
      const request = ++revision;
      void listLibrary(favorites.filter(f => f.song.source === "local").map(f => f.song.id)).then(({ tracks }) => {
        if (revision === request) setLibrary(new Map(tracks.map(track => [track.id, track])));
      }).catch(() => { if (revision === request) setLibrary(null); });
    };
    update();
    window.addEventListener("focus", update);
    window.addEventListener("wb-library-changed", update);
    return () => { ++revision; window.removeEventListener("focus", update); window.removeEventListener("wb-library-changed", update); };
  }, [needsLibrary, favorites]);
  const buildFavoriteItems = (lib: Map<string, LibraryTrack> | null): PlaylistItem[] => favorites.map(entry => {
    const local = entry.song.source === "local";
    const track = local ? lib?.get(entry.song.id) : undefined;
    const valid = !local || track?.availability === "available";
    return { id: entry.key, song: track ? toSong(libraryTrack(track)) : entry.song, valid, added_at: entry.addedAt,
      reason: valid ? null : lib ? "本地文件已失效，请重新导入或关联" : "尚未核实本地文件" };
  });
  const favoriteItems = useMemo<PlaylistItem[]>(() => buildFavoriteItems(library), [favorites, library]);
  const effectiveItems = isFavPlaylist ? favoriteItems : items;
  const existingKeys = useMemo(
    () => new Set(effectiveItems.map(item => favoriteKey(item.song))),
    [effectiveItems],
  );

  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [edit, setEdit] = useState<{ id: string | null; name: string } | null>(
      null,
    ),
    [deleting, setDeleting] = useState(false),
    [preview, setPreview] = useState<PlaylistPreview | null>(null),
    [importName, setImportName] = useState("");
  const guard = useRef(false),
    mounted = useRef(false),
    scope = useRef(new RequestScope()),
    draft = useRef<string | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const mergeKugouArtwork = (covers: Map<string, string>) => {
    setItems(previous => withKugouCovers(previous, covers));
    const patch = (playlist: LocalPlaylist): LocalPlaylist => {
      const artwork = playlist.artwork;
      const pic = artwork?.source === "kugou" && !artwork.pic ? covers.get(artwork.id) : undefined;
      return pic ? { ...playlist, artwork: { ...artwork!, pic } } : playlist;
    };
    setList(previous => previous.map(patch));
    setSelected(previous => (previous ? patch(previous) : previous));
  };
  // Empty responses may mean a transient network failure or a signed-out account.
  const coverMisses = useRef(new Map<string, number>());
  useEffect(() => musicService.onAccountChanged(source => {
    if (source === "kugou") coverMisses.current = new Map();
  }), []);
  const needsCover = (song?: Song | null): song is Song =>
    song?.source === "kugou" && !song.pic && (coverMisses.current.get(song.id) ?? 0) <= Date.now();
  const repairKugouArtwork = async (
    id: string,
    playlistId: string | null,
    rows: PlaylistItem[],
    summaries: LocalPlaylist[],
    priorityId?: string,
  ): Promise<PlaylistItem[]> => {
    const missingRows = rows.filter(row => needsCover(row.song));
    const missingSummaries = summaries.filter(p => needsCover(p.artwork));
    if (!missingRows.length && !missingSummaries.length) return rows;
    const requestedIds = [
      ...(priorityId ? [priorityId] : []),
      ...missingRows.map(row => row.song.id),
      ...missingSummaries.map(p => p.artwork!.id),
    ];
    const uniqueIds = [...new Set(requestedIds)].slice(0, MAX_KUGOU_COVER_LOOKUPS);
    const misses = coverMisses.current;
    const covers = await resolveKugouCovers(musicContext(scope.current, id), uniqueIds);
    if (!mounted.current || !scope.current.isCurrent(id) || misses !== coverMisses.current) return rows;
    const now = Date.now();
    for (const [key, until] of misses) if (until <= now) misses.delete(key);
    for (const songId of uniqueIds) {
      if (!covers.has(songId)) misses.set(songId, now + 60_000);
    }
    if (!covers.size) return rows;
    mergeKugouArtwork(covers);
    const repairs = new Map<string, ArtworkRepair[]>();
    const add = (target: string | null, songId: string) => {
      const pic = covers.get(songId);
      if (!target || !pic) return;
      const list = repairs.get(target) ?? [];
      if (!list.some(item => item.songId === songId)) list.push({ songId, pic });
      repairs.set(target, list);
    };
    for (const row of missingRows) add(playlistId, row.song.id);
    for (const summary of missingSummaries) add(summary.id, summary.artwork!.id);
    const ctx = musicContext(scope.current, id);
    await Promise.all([...repairs].map(([target, list]) => saveKugouArtwork(ctx, target, list)));
    return withKugouCovers(rows, covers);
  };
  /** Repair within a short budget so a slow or offline lookup cannot block playback. */
  const repairedWithinBudget = async (
    id: string,
    playlistId: string | null,
    rows: PlaylistItem[],
    priorityId?: string,
  ): Promise<PlaylistItem[]> => {
    const task = repairKugouArtwork(id, playlistId, rows, [], priorityId).catch(() => rows);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        task,
        new Promise<PlaylistItem[]>(resolve => {
          timer = setTimeout(() => resolve(rows), KUGOU_ARTWORK_BUDGET_MS);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  const read = async (target: LocalPlaylist | null = selectedRef.current) => {
    if (target?.id === COMBINED_FAVORITES_ID) {
      setSelected(onOpen ? null : combinedFavSummary);
      setLoading(false);
      return;
    }
    const id = scope.current.start();
    const ctx = musicContext(scope.current, id);
    setLoading(true);
    try {
      const result = (await playlists.list(ctx)).filter(row => (row.combined === true) === combined);
      const rows = target ? await playlists.items(target.id, ctx) : [];
      if (mounted.current && scope.current.isCurrent(id)) {
        const next = target
          ? (result.find((p) => p.id === target.id) ?? null)
          : null;
        setList(result);
        setItems(rows);
        setChecked(previous => new Set(rows.filter(row => previous.has(row.id)).map(row => row.id)));
        setSelected(onOpen ? null : next);
        if (next && onOpen) onOpen(next);
        else if (initialPlaylist && !next) onBack?.();
        // Older Kugou snapshots stored an empty pic; repair without blocking the page.
        void repairKugouArtwork(id, next?.id ?? target?.id ?? null, rows, result).catch(() => {});
      }
    } catch (cause) {
      if (
        mounted.current &&
        scope.current.isCurrent(id) &&
        !(cause instanceof RequestCancelled)
      )
        setError(String(cause));
    } finally {
      if (mounted.current && scope.current.isCurrent(id)) setLoading(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    void read(initialPlaylist ?? null);
    const changed = () => {
      if (!guard.current) void read();
    };
    window.addEventListener("wb-playlists-changed", changed);
    return () => {
      mounted.current = false;
      scope.current.cancel();
      window.removeEventListener("wb-playlists-changed", changed);
      if (draft.current) void playlists.discard(draft.current).catch(() => {});
    };
  }, []);
  const run = async (task: () => Promise<void>) => {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    scope.current.cancel();
    try {
      await task();
    } catch (cause) {
      if (mounted.current) {
        setError(String(cause));
        showToast?.(String(cause));
      }
    } finally {
      guard.current = false;
      if (mounted.current) {
        setBusy(false);
        setLoading(false);
      }
    }
  };
  const choose = (p: LocalPlaylist | null) => {
    if (guard.current) return;
    if (p && onOpen) {
      onOpen(p);
      return;
    }
    if (!p && onBack) {
      onBack();
      return;
    }
    setSelected(p);
    setBatch(false);
    setChecked(new Set());
    setItems([]);
    setError("");
    void read(p);
  };
  const closePreview = () => {
    if (guard.current) return;
    const token = draft.current;
    draft.current = null;
    setPreview(null);
    if (token) void playlists.discard(token).catch(() => {});
  };
  const pick = (folder = false) =>
    run(async () => {
      const value = await playlists.pick(folder);
      if (!value) return;
      if (!mounted.current) {
        void playlists.discard(value.token);
        return;
      }
      if (draft.current) await playlists.discard(draft.current);
      draft.current = value.token;
      setPreview(value);
      setImportName(value.name);
    });
  const importPreview = () =>
    run(async () => {
      if (!preview) return;
      const token = preview.token;
      try {
        const result = await playlists.commit(
          token,
          selected?.id ?? null,
          selected ? null : importName,
        );
        if (!result.persisted) throw Error("后端未确认导入提交");
        draft.current = null;
        if (mounted.current) {
          setPreview(null);
          setNotice(
            `导入完成：新增 ${result.added} 首，重复 ${result.duplicates} 首，跳过失效 ${result.skipped} 首`,
          );
          await read(
            selected ?? {
              id: result.id,
              name: importName,
              track_count: result.added,
            },
          );
        }
      } catch (cause) {
        draft.current = null;
        if (mounted.current) setPreview(null);
        throw Error(
          `导入失败，原歌单保持不变。请重新选择文件：${String(cause)}`,
        );
      }
    });
  const sortedItems = useMemo(() => orderedPlaylist(effectiveItems, selected?.id ?? "", sortMode, playCounts),
    [effectiveItems, selected?.id, sortMode, playCounts]);
  // 不受页内筛选影响；player.syncActivePlaylist 仅在队列仍为最近一次 playPlaylist 的
  // 原样快照且当前曲仍在列表时应用，用户拖过队列 / 插播 / 换歌时保持不变，也不重启 Audio。
  useEffect(() => {
    if (!selected || loading) return;
    player.syncActivePlaylist(sortedItems.filter(row => row.valid).map(row => row.song), selected.id);
  }, [selected?.id, loading, sortedItems]);
  const play = async (item?: PlaylistItem) => {
    if (loading || busy) return;
    let rows = sortedItems;
    if (isFavPlaylist && favorites.some(f => f.song.source === "local")) {
      const request = scope.current.start();
      try {
        const { tracks } = await listLibrary(favorites.filter(f=>f.song.source==="local").map(f=>f.song.id));
        if (!mounted.current || !scope.current.isCurrent(request)) return;
        const lib = new Map(tracks.map(track=>[track.id, track]));
        setLibrary(lib);
        rows = orderedPlaylist(buildFavoriteItems(lib), selected?.id ?? "", sortMode, playCounts);
      } catch { showToast?.("无法核验本地收藏，请重试"); return; }
    }
    const targetSong = item ?? rows.find(row => row.valid);
    if (selected && targetSong && needsCover(targetSong.song)) {
      const request = scope.current.start();
      const playlistId = selected.id === COMBINED_FAVORITES_ID ? null : selected.id;
      rows = await repairedWithinBudget(request, playlistId, rows, targetSong.song.id);
      if (!mounted.current || !scope.current.isCurrent(request)) return;
    } else if (selected && rows.some(row => needsCover(row.song))) {
      // 其余酷狗空封面不阻塞当前非酷狗/已缓存曲目起播，改走后台修复。
      const bgId = scope.current.start();
      const playlistId = selected.id === COMBINED_FAVORITES_ID ? null : selected.id;
      void repairKugouArtwork(bgId, playlistId, rows, [], targetSong?.song.source === "kugou" ? targetSong.song.id : undefined).catch(() => {});
    }
    const playable = rows.filter(row => row.valid);
    const first = item ?? playable[0];
    const index = playable.findIndex(row => row.id === first?.id);
    if (index < 0) { showToast?.("曲目已失效，请重新关联"); return; }
    if (combined || isFavPlaylist) {
      window.dispatchEvent(new Event("wb-music-open-stage"));
      void player.playPlaylist(playable.map(row => row.song), index, true, selected?.id);
    } else void player.playPlaylist(playable.map(row => row.song), index, false, selected?.id);
    const skipped = effectiveItems.length - playable.length;
    setNotice("播放 " + playable.length + " 首" + (skipped ? "，跳过失效 " + skipped + " 首" : ""));
  };

  const persistOrderedIds = (nextIds: string[], toastMsg?: string) => {
    if (!selected || guard.current) return;
    if (isFavPlaylist) {
      reorderMusicFavoritesByKeys(nextIds);
      if (toastMsg) showToast?.(toastMsg);
      return;
    }
    // 乐观更新本地视图，并原子落盘 SQLite
    const prevItems = items;
    const byId = new Map(items.map(row => [row.id, row]));
    const optimistic = nextIds.map(id => byId.get(id)).filter((r): r is PlaylistItem => !!r);
    if (optimistic.length === items.length) setItems(optimistic);
    void run(async () => {
      try {
        await playlists.reorder(selected.id, nextIds);
      } catch (cause) {
        // 落盘失败时先回滚到提交前快照，再回读数据库中的旧顺序。
        if (mounted.current) {
          setItems(prevItems);
          await read();
        }
        throw cause;
      }
      if (mounted.current) {
        await read();
        if (toastMsg) showToast?.(toastMsg);
      }
    });
  };

  const handleMoveDirection = (targetIds: string[], direction: BatchMoveDirection, switchToManual = false) => {
    if (!selected || !targetIds.length) return;
    if (switchToManual && sortMode !== "default") {
      setSortMode("default");
    }
    if (isFavPlaylist) {
      moveMusicFavoritesDirection(targetIds, direction);
      if (switchToManual && sortMode !== "default") showToast?.("已切回手动排序并置顶");
      return;
    }
    if ((direction === "up" || direction === "down") && !switchToManual) {
      void run(async () => {
        await playlists.move(selected.id, targetIds, direction === "up");
        if (mounted.current) await read();
      });
      return;
    }
    const baseIds = effectiveItems.map(row => row.id);
    const nextIds = moveSelectedIdsInOrder(baseIds, new Set(targetIds), direction);
    persistOrderedIds(nextIds, switchToManual && sortMode !== "default" ? "已切回手动排序并置顶" : undefined);
  };

  /**
   * 手动序拖动落盘。`selectedIds` 只由批量模式下拖动“已勾选行”时传入；
   * 单条拖动 / 旧的两参调用仍走 `reorderArray`。整组已选条目保持相对顺序一起移动，
   * 结果通过既有 `persistOrderedIds` 乐观更新并落盘（综合收藏走 keys 重排），不触发播放。
   */
  const handleReorder = (fromIndex: number, toIndex: number, selectedIds: string[] = []) => {
    if (!selected || sortMode !== "default" || fromIndex === toIndex) return;
    const baseIds = effectiveItems.map(row => row.id);
    const nextIds = moveSelectedGroupInOrder(baseIds, selectedIds, fromIndex, toIndex);
    // 整组已经连续且落点在组内时顺序不变：不提交无意义的写入与回读。
    if (nextIds.length === baseIds.length && nextIds.every((id, index) => id === baseIds[index])) return;
    persistOrderedIds(nextIds);
  };

  const management = (
    <>
      <button disabled={busy} onClick={() => setEdit({ id: null, name: "" })}>
        新建歌单
      </button>
      {!combined && <>
        <button disabled={busy} onClick={() => void pick()}>导入 M3U</button>
        <button disabled={busy} onClick={() => void pick(true)}>从文件夹导入 M3U</button>
      </>}
      <button
        disabled={busy}
        onClick={() => {
          setError("");
          void read();
        }}
      >
        刷新
      </button>
      {selected && (
        <>
          <button
            disabled={busy}
            onClick={() => setEdit({ id: selected.id, name: selected.name })}
          >
            重命名
          </button>
          {!combined && !selected.combined && !isFavPlaylist &&
            <button disabled={busy || loading} onClick={() => setUpgrade(true)}>升级为综合歌单</button>}
          <button disabled={busy} onClick={() => setDeleting(true)}>
            删除歌单
          </button>
          {(["m3u8", "m3u"] as const).map((format) => (
            <button
              key={format}
              disabled={busy || loading || !items.some((i) => i.valid)}
              onClick={() =>
                void run(async () => {
                  const result = await playlists.export(selected.id, format);
                  if (mounted.current && result)
                    setNotice(
                      `已导出 ${result.written} 首，跳过失效 ${result.skipped} 首`,
                    );
                })
              }
            >
              导出 .{format}
            </button>
          ))}
        </>
      )}
    </>
  );

  const playPlaylistSummary = (pl: LocalPlaylist) => {
    void run(async () => {
      const id = scope.current.start();
      let rows: PlaylistItem[];
      if (pl.id === COMBINED_FAVORITES_ID) {
        let lib = library;
        if (favorites.some(entry => entry.song.source === "local")) {
          const { tracks } = await listLibrary(favorites.filter(f => f.song.source === "local").map(f => f.song.id));
          if (!mounted.current || !scope.current.isCurrent(id)) return;
          lib = new Map(tracks.map(track => [track.id, track]));
          setLibrary(lib);
        }
        rows = buildFavoriteItems(lib);
      } else {
        rows = await playlists.items(pl.id, musicContext(scope.current, id));
      }
      if (!mounted.current || !scope.current.isCurrent(id)) return;
      const ordered = orderedPlaylist(rows, pl.id);
      const firstValid = ordered.find(row => row.valid);
      if (firstValid && needsCover(firstValid.song)) {
        rows = await repairedWithinBudget(id, pl.id === COMBINED_FAVORITES_ID ? null : pl.id, rows, firstValid.song.id);
        if (!mounted.current || !scope.current.isCurrent(id)) return;
      }
      const playable = orderedPlaylist(rows, pl.id).filter(row => row.valid).map(row => row.song);
      if (!playable.length) {
        showToast?.("歌单暂无可播放曲目");
        return;
      }
      if (combined || pl.combined) window.dispatchEvent(new Event("wb-music-open-stage"));
      void player.playPlaylist(playable, 0, Boolean(combined || pl.combined), pl.id);
      showToast?.(`开始播放「${pl.name}」（${playable.length} 首）`);
    });
  };

  useEffect(() => {
    setChecked(prev => {
      if (!prev.size) return prev;
      const alive = new Set(effectiveItems.map(item => item.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (alive.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [effectiveItems]);

  const selectedPlayableSongs = sortedItems.filter(row => row.valid && checked.has(row.id)).map(row => row.song);

  return (
    <>
      {selected ? (
        <LocalPlaylistPage
          playlist={isFavPlaylist ? combinedFavSummary : selected}
          items={sortedItems}
          loading={loading && !isFavPlaylist}
          busy={busy}
          error={error}
          notice={notice}
          sort={sort}
          sortMode={sortMode}
          isFavoritesPlaylist={isFavPlaylist}
          actions={management}
          showToast={showToast}
          onRelink={isFavPlaylist && library ? item => { setLinking(item); setLinkQuery(item.song.name); } : undefined}
          onBack={() => choose(null)}
          onAdd={isFavPlaylist ? undefined : () => setAdding(true)}
          onPlay={play}
          onPlayBatch={() => {
            if (!selectedPlayableSongs.length) return;
            // 「播放所选」只是子集，不记录歌单快照：之后的排序/增删不得把队列扩成整个歌单。
            void player.playPlaylist(selectedPlayableSongs, 0, combined || isFavPlaylist, null);
            setBatch(false);
            setChecked(new Set());
          }}
          onOneShot={(item) => {
            player.insertOneShot([item.song]);
            showToast?.(`已一次性插播《${item.song.name}》（播完自动出队）`);
          }}
          onBatchOneShot={() => {
            if (!selectedPlayableSongs.length) return;
            player.insertOneShot(selectedPlayableSongs);
            showToast?.(`已一次性插播 ${selectedPlayableSongs.length} 首歌曲（播完自动出队）`);
            setBatch(false);
            setChecked(new Set());
          }}
          onBatchAddToQueue={() => {
            if (!selectedPlayableSongs.length) return;
            const added = player.addToCurrentQueue(selectedPlayableSongs);
            showToast?.(`当前队列新增 ${added} 首，重复 ${selectedPlayableSongs.length - added} 首，失效 ${checked.size - selectedPlayableSongs.length} 首`);
            setBatch(false);
            setChecked(new Set());
          }}
          onBatchAddToPlaylist={() => {
            if (!selectedPlayableSongs.length) return;
            setSavingBatchSongs(selectedPlayableSongs);
          }}
          onSort={() => setSortMode(sortMode === "title-asc" ? "title-desc" : sortMode === "title-desc" ? "default" : "title-asc")}
          onSortModeChange={(mode) => setSortMode(mode)}
          onSavedOrder={() => setSortMode("default")}
          onEnterManualEdit={() => {
            if (sortMode !== "default") setSortMode("default");
            setBatch(true);
            setChecked(new Set());
          }}
          batch={batch}
          onToggleBatch={() => { setBatch(!batch); setChecked(new Set()); }}
          checked={checked}
          onCheck={(ids, value) => setChecked(previous => {
            const next = new Set(previous);
            for (const id of ids) { if (value) next.add(id); else next.delete(id); }
            return next;
          })}
          onRemoveBatch={() => setRemoveBatch(true)}
          onMove={sortMode === "default" ? (ids, up) => {
            if (isFavPlaylist) {
              moveMusicFavorites(ids, up);
              return;
            }
            void run(async () => {
              await playlists.move(selected.id, ids, up);
              if (mounted.current) await read();
            });
          } : undefined}
          onMoveDirection={handleMoveDirection}
          onReorder={sortMode === "default" ? handleReorder : undefined}
          onRemove={(item) => {
            if (isFavPlaylist) {
              removeMusicFavorites([item.id]);
              setNotice(`已从综合收藏移除《${item.song.name}》`);
              return;
            }
            void run(async () => {
              await playlists.remove(selected.id, item.id);
              if (mounted.current) await read();
            });
          }}
        />
      ) : (
        <div className="mp-local-playlists" aria-busy={busy || loading}>
          <div className="mp-playlist-actions">{management}</div>
          {error && (
            <div className="mp-error" role="alert">
              {error}
            </div>
          )}
          {notice && (
            <p role="status" className="mp-lyric-hint">
              {notice}
            </p>
          )}
          {loading && <p role="status">读取歌单中…</p>}
          <div className="mp-playlist-items">
            {combined && (
              <div className="mp-playlist-summary-row" key={COMBINED_FAVORITES_ID}>
                <button
                  className="mp-playlist-summary mp-favorites-summary"
                  disabled={busy}
                  onClick={() => choose(combinedFavSummary)}
                >
                  <span className="mp-favorites-cover" aria-hidden="true">
                    {combinedFavSummary.artwork?.pic ? <TrackArtwork song={combinedFavSummary.artwork} /> : <Icon name="heart" size={18} />}
                  </span>
                  <span className="mp-playlist-summary-copy">
                    <strong>综合收藏</strong>
                    <small className="mp-playlist-summary-meta">
                      <span>{combinedFavSummary.track_count} 首</span>
                      {favSources.length > 0 && (
                        <span className="mp-playlist-source-icons" aria-hidden="true">
                          {favSources.map(src => <MusicSourceIcon key={src} source={src} size={12} />)}
                        </span>
                      )}
                    </small>
                  </span>
                </button>
                <button
                  type="button"
                  className="mp-playlist-quick-play"
                  disabled={busy || !favorites.length}
                  title="播放综合收藏"
                  aria-label="播放综合收藏"
                  onClick={() => playPlaylistSummary(combinedFavSummary)}
                >
                  <Icon name="play" size={14} />
                </button>
              </div>
            )}
            {list.map((p) => {
              const sources = (p.sources ?? []).filter(
                (s): s is SourceId => s === "local" || s === "netease" || s === "kugou" || s === "qqmusic",
              );
              return (
                <div className="mp-playlist-summary-row" key={p.id}>
                  <button
                    className="mp-playlist-summary"
                    disabled={busy}
                    onClick={() => choose(p)}
                  >
                    <TrackArtwork song={p.artwork ?? undefined} />
                    <span className="mp-playlist-summary-copy">
                      <strong>{p.name}</strong>
                      <small className="mp-playlist-summary-meta">
                        <span>{p.track_count} 首</span>
                        {p.combined && sources.length > 0 && (
                          <span className="mp-playlist-source-icons" aria-hidden="true">
                            {sources.map(src => <MusicSourceIcon key={src} source={src} size={12} />)}
                          </span>
                        )}
                      </small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mp-playlist-quick-play"
                    disabled={busy || p.track_count <= 0}
                    title={`播放「${p.name}」`}
                    aria-label={`快捷播放歌单 ${p.name}`}
                    onClick={() => playPlaylistSummary(p)}
                  >
                    <Icon name="play" size={14} />
                  </button>
                </div>
              );
            })}
            {!loading && !list.length && (
              <p>{combined ? "暂无综合歌单。新建后可添加本地和在线歌曲。" : "暂无本地歌单，创建一个或导入 M3U。"}</p>
            )}
          </div>
        </div>
      )}
      {linking && <LibraryDialog title="重新关联本地收藏" onClose={() => setLinking(null)}>
        <p>选择曲库歌曲替换《{linking.song.name}》，保留收藏时间和位置。找不到时请先重新导入原文件。</p>
        <input aria-label="搜索替换歌曲" value={linkQuery} onChange={e => setLinkQuery(e.target.value)} />
        <div style={{ maxHeight: "42vh", overflowY: "auto" }}>{[...(library?.values() ?? [])].filter(t =>
          t.availability === "available" && [t.title, ...t.artists].join(" ").toLowerCase().includes(linkQuery.trim().toLowerCase())
        ).slice(0, 100).map(t => <p key={t.id}><button className="btn btn-soft" title={t.canonical_path}
          onClick={() => {
            if (!relinkFavorite(linking.id, toSong(libraryTrack(t)))) { showToast?.("目标已收藏或原收藏已移除"); return; }
            setLinking(null);
          }}>{t.title} · {t.artists.join("/")}</button></p>)}</div>
        <button className="btn btn-soft" onClick={() => setLinking(null)}>取消</button>
      </LibraryDialog>}
      {upgrade && selected && <LibraryDialog title="升级为综合歌单" locked={busy} onClose={() => setUpgrade(false)}>
        <p>《{selected.name}》共 {items.length} 首，其中 {items.filter(item => !item.valid).length} 首失效。所有曲目、顺序、收藏和当前播放进度均保留。</p>
        <p>升级后请在综合歌单中管理，可添加四个来源的歌曲。此操作不可直接撤销。</p>
        {error && <p role="alert">{error}</p>}
        <div className="mp-playlist-actions"><button disabled={busy} onClick={() => setUpgrade(false)}>取消</button>
          <button disabled={busy} onClick={() => void run(async () => {
            await playlists.upgrade(selected.id);
            window.dispatchEvent(new Event("wb-playlists-changed"));
            if (!mounted.current) return;
            setUpgrade(false); setSelected(null);
            showToast?.("已升级，请在综合歌单中继续添加歌曲");
            if (onBack) onBack(); else await read(null);
          })}>确认升级</button></div>
      </LibraryDialog>}
      {adding && selected && (
        <PlaylistSongPicker
          id={selected.id}
          combined={Boolean(combined || selected.combined || items.some(item => item.song.source !== "local"))}
          existingKeys={existingKeys}
          onOpenAccounts={onOpenAccounts}
          onClose={() => setAdding(false)}
          onAdded={(count) => {
            setAdding(false);
            setNotice(`已添加 ${count} 首歌曲`);
            void read();
          }}
        />
      )}
      {savingBatchSongs && (
        <SaveSongsDialog
          songs={savingBatchSongs}
          onClose={() => setSavingBatchSongs(null)}
          onSaved={(result) => {
            showToast?.(`已添加 ${result.added} 首歌曲`);
            setBatch(false);
            setChecked(new Set());
          }}
        />
      )}
      {edit && (
        <LibraryDialog
          title={edit.id ? "重命名歌单" : "新建歌单"}
          locked={busy}
          onClose={() => setEdit(null)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const id = await playlists.save(edit.id, edit.name, combined);
                if (mounted.current) {
                  setEdit(null);
                  await read(
                    edit.id
                      ? {
                          id,
                          name: edit.name,
                          track_count: selected?.track_count ?? 0,
                        }
                      : null,
                  );
                }
              });
            }}
          >
            <input
              className="input"
              aria-label="歌单名称"
              maxLength={100}
              value={edit.name}
              disabled={busy}
              onChange={(event) =>
                setEdit({ ...edit, name: event.target.value })
              }
            />
            {error && (
              <div className="mp-error" role="alert">
                {error}
              </div>
            )}
            <div className="modal-actions">
              <button
                className="btn btn-soft"
                type="button"
                disabled={busy}
                onClick={() => setEdit(null)}
              >
                取消
              </button>
              <button
                className="btn btn-primary"
                type="submit"
                disabled={busy || !edit.name.trim()}
              >
                保存
              </button>
            </div>
          </form>
        </LibraryDialog>
      )}
      {deleting && selected && (
        <LibraryDialog
          title="删除歌单"
          locked={busy}
          onClose={() => setDeleting(false)}
        >
          <p>仅删除“{selected.name}”歌单，本地曲库和硬盘上的音频文件不会删除。</p>
          {error && (
            <div className="mp-error" role="alert">
              {error}
            </div>
          )}
          <div className="modal-actions">
            <button
              className="btn btn-soft"
              disabled={busy}
              onClick={() => setDeleting(false)}
            >
              取消
            </button>
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await playlists.delete(selected.id);
                  if (mounted.current) {
                    setDeleting(false);
                    setNotice("歌单已删除");
                    await read(null);
                    onBack?.();
                  }
                })
              }
            >
              确认删除
            </button>
          </div>
        </LibraryDialog>
      )}
      {removeBatch && selected && (
        <MusicRemovalDialog
          title={isFavPlaylist ? "批量取消收藏" : "批量移出歌单"}
          songs={effectiveItems.filter(row => checked.has(row.id)).map(row => row.song)}
          playlistName={selected.name}
          impact={
            isFavPlaylist
              ? "仅从综合收藏移出所选曲目，本地曲库及其他自建歌单不受影响。"
              : `仅从“${selected.name}”移出所选曲目，本地曲库与硬盘原音频文件将完整保留。`
          }
          busy={busy}
          error={error}
          confirmLabel="确认移出"
          onConfirm={() => {
            const ids = [...checked];
            if (isFavPlaylist) {
              removeMusicFavorites(ids);
              setRemoveBatch(false);
              setBatch(false);
              setChecked(new Set());
              setNotice(`已移出 ${ids.length} 首`);
              return;
            }
            void run(async () => {
              const removed = await playlists.removeMany(selected.id, ids);
              if (mounted.current) {
                setRemoveBatch(false);
                setBatch(false);
                setChecked(new Set());
                setNotice(`已移出 ${removed} 首`);
                await read();
              }
            });
          }}
          onClose={() => setRemoveBatch(false)}
        />
      )}
      {preview && (
        <LibraryDialog
          title="M3U 导入预览"
          locked={busy}
          onClose={closePreview}
        >
          {!selected && (
            <label>
              歌单名称
              <input
                className="input"
                maxLength={100}
                value={importName}
                disabled={busy}
                onChange={(event) => setImportName(event.target.value)}
              />
            </label>
          )}
          <p>
            有效 {preview.valid_count} 首，失效 {preview.invalid_count} 首。导入会跳过失效和重复曲目。
          </p>
          {preview.issues.length > 0 && (
            <ul className="mp-import-issues">
              {preview.issues.map((issue, index) => (
                <li key={index}>{issue}</li>
              ))}
            </ul>
          )}
          <div className="modal-actions">
            <button
              className="btn btn-soft"
              disabled={busy}
              onClick={closePreview}
            >
              取消
            </button>
            <button
              className="btn btn-primary"
              disabled={busy || (!selected && !importName.trim())}
              onClick={() => void importPreview()}
            >
              确认导入
            </button>
          </div>
        </LibraryDialog>
      )}
    </>
  );
}
