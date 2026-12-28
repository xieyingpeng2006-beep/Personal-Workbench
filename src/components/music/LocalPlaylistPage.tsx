import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { LocalPlaylist, PlaylistItem } from "../../lib/music/playlists";
import { requestAddToPlaylist } from "../../lib/music/playlists";
import { player, fmtTime } from "../../lib/player";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { usePointerReorder } from "../../hooks/usePointerReorder";
import { Icon } from "../../lib/icons";
import { TrackArtwork } from "./TrackArtwork";
import { MusicSourceTag } from "./MusicPlatformIcon";
import { MusicSortPopover } from "./MusicSortPopover";
import { SaveSongsDialog } from "./PlaylistContextMenu";
import { favoriteKey, toggleMusicFavorite, useMusicFavorites } from "../../lib/music/favorites";
import type { BatchMoveDirection, MusicSortMode } from "../../lib/music/sort";
import type { Song } from "../../lib/music/types";
import "../../styles/localPlaylist.css";

/** Presentation for playlists saved in the app. */
export function LocalPlaylistPage({
  playlist,
  items,
  loading,
  busy,
  error,
  notice,
  sort,
  sortMode = "default",
  actions,
  showToast,
  isFavoritesPlaylist = false,
  onRelink,
  onBack,
  onAdd,
  onPlay,
  onPlayBatch,
  onOneShot,
  onBatchOneShot,
  onBatchAddToQueue,
  onBatchAddToPlaylist,
  onRemove,
  onSort,
  onSortModeChange,
  onMove,
  onMoveDirection,
  onReorder,
  onSavedOrder,
  batch,
  onToggleBatch,
  onEnterManualEdit,
  checked,
  onCheck,
  onRemoveBatch,
}: {
  playlist: LocalPlaylist;
  items: PlaylistItem[];
  loading: boolean;
  busy: boolean;
  error: string;
  notice: string;
  sort: "saved" | "asc" | "desc";
  sortMode?: MusicSortMode;
  actions: ReactNode;
  showToast?: (message: string) => void;
  isFavoritesPlaylist?: boolean;
  onRelink?: (item: PlaylistItem) => void;
  onBack: () => void;
  onAdd?: () => void;
  onPlay: (item?: PlaylistItem) => void;
  onPlayBatch?: () => void;
  onOneShot?: (item: PlaylistItem) => void;
  onBatchOneShot?: () => void;
  onBatchAddToQueue?: () => void;
  onBatchAddToPlaylist?: () => void;
  onRemove: (item: PlaylistItem) => void;
  onSort: () => void;
  onSortModeChange?: (mode: MusicSortMode) => void;
  onMove?: (ids: string[], up: boolean) => void;
  onMoveDirection?: (ids: string[], direction: BatchMoveDirection, switchToManual?: boolean) => void;
  /** 批量 + 手动序下拖动已勾选行时，第三参传入全部已选条目 id；普通单条拖动仍只传两个参数。 */
  onReorder?: (fromIndex: number, toIndex: number, selectedIds?: string[]) => void;
  onSavedOrder: () => void;
  batch: boolean;
  onToggleBatch: () => void;
  onEnterManualEdit?: () => void;
  checked: ReadonlySet<string>;
  onCheck: (ids: string[], value: boolean) => void;
  onRemoveBatch: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const current = usePlayerValue(() => player.song ? `${player.song.source}:${player.song.id}` : "");
  const favorites = useMusicFavorites();
  const favSet = useMemo(() => new Set(favorites.map(f => f.key)), [favorites]);
  const [rowMenu, setRowMenu] = useState<{ item: PlaylistItem; index: number; left: number; top: number } | null>(null);
  const [savingSongs, setSavingSongs] = useState<Song[] | null>(null);
  const [filterText, setFilterText] = useState("");
  useEffect(() => { setFilterText(""); }, [playlist.id]);
  const visibleItems = useMemo(() => {
    const kw = filterText.trim().toLowerCase();
    if (!kw) return items;
    return items.filter(item =>
      item.song.name.toLowerCase().includes(kw) ||
      item.song.artist.toLowerCase().includes(kw) ||
      item.song.album.toLowerCase().includes(kw),
    );
  }, [items, filterText]);

  useEffect(() => { heading.current?.focus(); }, [playlist.id]);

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

  const cover = (playlist.artwork?.pic ? playlist.artwork : null) ?? items.find(item => item.valid && item.song.pic)?.song ?? null;
  const hasOnlineTracks = playlist.combined || items.some(item => item.song.source !== "local");
  const label = isFavoritesPlaylist ? "综合收藏" : playlist.combined ? "综合歌单" : "本地歌单";
  const ids = visibleItems.map(item => item.id);
  const selectedInList = items.filter(item => checked.has(item.id)).map(item => item.id);
  const isManualSort = sortMode === "default";
  const canDrag = isManualSort && !filterText.trim() && !!onReorder && items.length > 1 && !busy && !loading;
  const selectedValid = items.filter(item => item.valid && checked.has(item.id)).length;
  const canMoveUp = !filterText.trim() && ids.some((id, index) => checked.has(id) && index > 0 && !checked.has(ids[index - 1]));
  const canMoveDown = !filterText.trim() && ids.some((id, index) => checked.has(id) && index + 1 < ids.length && !checked.has(ids[index + 1]));
  const { dragIndex, overIndex, onRowPointerDown, onHandlePointerDown, onClickCapture, onDoubleClickCapture } = usePointerReorder({
    listRef,
    enabled: canDrag,
    onReorder: (fromIndex, toIndex) => {
      const draggedId = ids[fromIndex];
      if (batch && selectedInList.length > 1 && draggedId !== undefined && checked.has(draggedId)) {
        onReorder?.(fromIndex, toIndex, selectedInList);
        return;
      }
      onReorder?.(fromIndex, toIndex);
    },
  });
  // 拖动的是已勾选行且勾选了多首：整组已选行一起显示拖动高亮，落点仍由 drag-over 标出。
  const groupDragActive = batch && dragIndex !== null && selectedInList.length > 1 && checked.has(ids[dragIndex]);

  // 「自定义排序」/弹层「编辑」：清空会阻止拖动的筛选，切回手动序并进入批量拖动工具栏。
  // 即使调用方只传了 onSortModeChange（没有 onEnterManualEdit），也能独立工作。
  const enterManualEdit = () => {
    setFilterText("");
    if (onEnterManualEdit) {
      onEnterManualEdit();
      return;
    }
    if (!isManualSort) onSortModeChange?.("default");
    if (!batch) onToggleBatch();
  };

  const openRowMenu = (e: React.MouseEvent<HTMLButtonElement>, item: PlaylistItem, index: number) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuW = 192;
    const menuH = 268;
    const left = Math.max(8, Math.min(rect.right - menuW, window.innerWidth - menuW - 8));
    const top = rect.bottom + 6 + menuH <= window.innerHeight - 8 ? rect.bottom + 6 : Math.max(8, rect.top - menuH - 6);
    setRowMenu({ item, index, left, top });
  };

  return <section className={"artist-page local-playlist-page" + (playlist.combined ? " combined-playlist-page" : "")} aria-label={label + "详情"} aria-busy={busy || loading}>
    <div className="artist-navigation">
      <button disabled={busy} onClick={onBack}>← 返回我的歌单</button>
      <span title={label + " - " + playlist.name}>{label} - {playlist.name}</span>
    </div>
    <div className="artist-page-content">
      <div className="artist-hero">
        <div className={"playlist-cover" + (isFavoritesPlaylist && !cover ? " is-favorites-cover" : "")}>
          {isFavoritesPlaylist && !cover ? <Icon name="heart" size={46} /> : <TrackArtwork song={cover ?? undefined} />}
        </div>
        <div className="artist-intro">
          <h1 ref={heading} tabIndex={-1}>{playlist.name}</h1>
          <div className="artist-stats">
            <span>{isFavoritesPlaylist ? "全音源收藏 · 跨平台混编" : playlist.combined ? "综合混编歌单" : "我创建的歌单"}</span>
            <span>{loading ? playlist.track_count : items.length} 首</span>
          </div>
          <div className="local-playlist-primary">
            <button className="artist-play-all" disabled={busy || loading || !items.some(item => item.valid)} onClick={() => onPlay()}>
              <Icon name="play" size={16} />播放全部
            </button>
            {onAdd && !isFavoritesPlaylist && (
              <button className="local-playlist-add" disabled={busy || loading} onClick={onAdd}>
                <Icon name="plus" size={16} />添加歌曲
              </button>
            )}
            <button className="local-playlist-add" disabled={busy || loading || !items.length} aria-pressed={batch} onClick={onToggleBatch}>
              <Icon name="list-checks" size={15} />{batch ? "退出批量" : "批量操作"}
            </button>
            {onSortModeChange && (
              <MusicSortPopover
                mode={sortMode}
                disabled={busy || loading}
                showEditManual={items.length > 0}
                ariaLabel="歌单排序方式"
                onSelect={mode => {
                  if (mode === "default") setFilterText("");
                  onSortModeChange(mode);
                }}
                onEditManual={enterManualEdit}
              />
            )}
            {items.length > 1 && onEnterManualEdit && (
              <button
                type="button"
                className="local-playlist-add"
                disabled={busy || loading}
                aria-pressed={isManualSort}
                title="切回手动排序并开启拖动调序"
                onClick={enterManualEdit}
              >
                <Icon name="grip" size={15} />自定义排序
              </button>
            )}
            {!isFavoritesPlaylist && (
              <details className="local-playlist-tools">
                <summary title="歌单总设置（重命名 / 导出 / 导入 / 删除）"><Icon name="gear" size={15} /><span>歌单设置</span></summary>
                <div className="local-playlist-menu">{actions}</div>
              </details>
            )}
          </div>
        </div>
      </div>
      {!batch && items.length > 0 && (
        <div className="mp-quick-toolbar" role="toolbar" aria-label="歌单曲目筛选">
          <span className="mp-quick-toolbar-count">
            {filterText.trim() ? `筛选到 ${visibleItems.length} / ${items.length} 首` : `共 ${items.length} 首歌曲`}
          </span>
          <input
            className="mp-playlist-filter-input"
            type="search"
            aria-label="筛选歌单内歌曲"
            placeholder="在当前歌单内搜索歌名、歌手或专辑…"
            value={filterText}
            onChange={e => setFilterText(e.target.value)}
          />
        </div>
      )}
      {error && <p className="artist-notice" role="alert">{error}</p>}
      {notice && <p className="artist-notice" role="status">{notice}</p>}
      {loading && <p className="artist-notice" role="status">读取歌单中…</p>}
      {!loading && !items.length && (
        <p className="artist-notice">
          {isFavoritesPlaylist ? "还没有收藏歌曲，在任意曲库、搜索结果或播放条点击爱心即可收藏。" : "歌单还是空的，可点击“添加歌曲”或右键歌曲添加。"}
        </p>
      )}
      {batch && <div className="music-batch-actions mp-playlist-actions" role="group" aria-label="歌单批量操作">
        <label className="music-batch-toggle">
          <input type="checkbox" checked={ids.length > 0 && ids.every(id => checked.has(id))}
            disabled={busy || loading || !ids.length} onChange={event => onCheck(ids, event.target.checked)} />
          全选
        </label>
        <span className="mp-batch-count">已选 {checked.size} 首{checked.size > selectedValid && `（跳过失效 ${checked.size - selectedValid} 首）`}</span>
        {onPlayBatch && <button type="button" disabled={busy || loading || !selectedValid} onClick={onPlayBatch}>播放所选</button>}
        {onBatchOneShot && <button type="button" disabled={busy || loading || !selectedValid} onClick={onBatchOneShot}>一次性插播</button>}
        {onBatchAddToQueue && <button type="button" disabled={busy || loading || !selectedValid} onClick={onBatchAddToQueue}>加入队列</button>}
        {onBatchAddToPlaylist && <button type="button" disabled={busy || loading || !selectedValid} onClick={onBatchAddToPlaylist}>加到歌单</button>}
        <button type="button" className="is-danger" disabled={busy || loading || !checked.size} onClick={onRemoveBatch}>批量移出</button>
        {onMove ? <>
          {onMoveDirection && <button type="button" disabled={busy || loading || !canMoveUp} onClick={() => onMoveDirection([...checked], "top")}>置顶</button>}
          <button type="button" disabled={busy || loading || !canMoveUp} onClick={() => onMove([...checked], true)}>批量上移</button>
          <button type="button" disabled={busy || loading || !canMoveDown} onClick={() => onMove([...checked], false)}>批量下移</button>
          {onMoveDirection && <button type="button" disabled={busy || loading || !canMoveDown} onClick={() => onMoveDirection([...checked], "bottom")}>置底</button>}
        </> : <button type="button" disabled={busy || loading} onClick={onSavedOrder}>按保存顺序编辑</button>}
      </div>}
      {batch && filterText.trim() && <p className="mp-drag-hint">清除筛选后可调整顺序</p>}
      {canDrag && batch && <p className="mp-drag-hint">
        提示：按住歌曲行或拖拽手柄即可上下拖动自定义排序。<span className="mp-drag-group-hint">拖动已勾选歌曲可整批移动</span>
      </p>}
      <div
        ref={listRef}
        className="online-song-scroll"
        role="region"
        aria-label={`${playlist.name}的歌曲`}
        tabIndex={0}
        onClickCapture={onClickCapture}
        onDoubleClickCapture={onDoubleClickCapture}
      >
        <table className="online-song-list">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col" aria-sort={sort === "saved" ? "none" : sort === "desc" ? "descending" : "ascending"}>
                <button className="local-playlist-sort" aria-label="按歌单歌曲标题排序" onClick={onSort}>
                  歌曲{sort === "asc" ? " ↑" : sort === "desc" ? " ↓" : ""}
                </button>
              </th>
              <th scope="col">歌手</th>
              {playlist.combined && <th scope="col">来源</th>}
              <th scope="col">专辑</th>
              <th scope="col">时长</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            {visibleItems.map((item, index) => {
              const song = item.song;
              const selected = current === `${song.source}:${song.id}`;
              const liked = favSet.has(favoriteKey(song));
              const groupDragged = groupDragActive && checked.has(item.id);
              return (
                <tr
                  key={item.id}
                  data-source={song.source}
                  data-reorder-index={index}
                  onPointerDown={canDrag ? (e) => onRowPointerDown(index, e) : undefined}
                  className={
                    (selected ? "is-current " : "") +
                    (item.valid ? "" : "is-unavailable ") +
                    (overIndex === index ? "drag-over " : "") +
                    (dragIndex === index || groupDragged ? "is-dragging " : "") +
                    (groupDragged ? "is-group-dragging" : "")
                  }
                  aria-current={selected || undefined}
                  onDoubleClick={() => { if (!batch) onPlay(item); }}
                  onContextMenu={event => requestAddToPlaylist(event, song)}
                >
                  <td className="online-number">
                    {batch ? (
                      <input type="checkbox" aria-label={"选择 " + song.name} checked={checked.has(item.id)}
                        disabled={busy || loading} onChange={event => onCheck([item.id], event.target.checked)} />
                    ) : canDrag ? (
                      <span className="mp-row-num-wrap">
                        <span className="mp-row-num">{String(index + 1).padStart(2, "0")}</span>
                        <span
                          className="mp-row-grip"
                          title="拖动调整顺序"
                          aria-hidden="true"
                          onPointerDown={e => { e.stopPropagation(); onHandlePointerDown(index, e); }}
                        ><Icon name="grip" size={13} /></span>
                      </span>
                    ) : String(index + 1).padStart(2, "0")}
                  </td>
                  <td>
                    <button className="online-song-title" disabled={!item.valid || busy || loading} onClick={() => onPlay(item)} aria-label={`播放 ${song.name}`}>
                      <TrackArtwork song={song} />
                      <span>
                        <strong title={song.name}>
                          {selected && <span className="mp-playing-bars" aria-hidden="true"><Icon name="rhythm" size={13} /></span>}
                          {song.name}
                        </strong>
                        {!item.valid && <small title={item.reason ?? ""}>失效</small>}
                      </span>
                    </button>
                  </td>
                  <td title={song.artist}>{song.artist || "未知歌手"}{!playlist.combined && hasOnlineTracks && <MusicSourceTag source={song.source} />}</td>
                  {playlist.combined && <td className="online-source-cell"><MusicSourceTag source={song.source} /></td>}
                  <td title={song.album}>{song.album || "未知专辑"}</td>
                  <td className="online-duration">{song.durationMs > 0 ? fmtTime(song.durationMs / 1000) : "—"}</td>
                  <td>
                    <div className="online-actions">
                      {batch && canDrag ? (
                        <span
                          className="mp-batch-drag-handle"
                          title="按住拖动排序"
                          aria-hidden="true"
                          onPointerDown={e => { e.stopPropagation(); onHandlePointerDown(index, e); }}
                        ><Icon name="grip" size={16} /></span>
                      ) : (
                        <>
                          <button type="button" disabled={!item.valid || busy || loading} aria-label={`立即播放 ${song.name}`} title="播放" onClick={() => onPlay(item)}>
                            <Icon name="play" size={14} />
                          </button>
                          <button
                            type="button"
                            className={"mp-fav-btn" + (liked ? " is-liked" : "")}
                            data-source={song.source}
                            aria-pressed={liked}
                            disabled={busy || loading}
                            aria-label={liked ? `取消收藏 ${song.name}` : `收藏 ${song.name}`}
                            title={liked ? "取消收藏" : "收藏到综合收藏"}
                            onClick={() => toggleMusicFavorite(song)}
                          >
                            <Icon name="heart" size={14} />
                          </button>
                          {onOneShot && (
                            <button type="button" disabled={!item.valid || busy || loading} aria-label={`一次性插播 ${song.name}`} title="一次性插播（播完自动出队）" onClick={() => onOneShot(item)}>
                              <Icon name="list-plus" size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy || loading}
                            aria-label={`更多歌曲操作 ${song.name}`}
                            aria-haspopup="menu"
                            title="更多操作（置顶 / 排序 / 加入队列 / 移除）"
                            onClick={e => openRowMenu(e, item, index)}
                          >
                            <Icon name="more-v" size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>

    {rowMenu && createPortal(
      <div
        role="menu"
        className="mp-song-menu mp-row-action-menu"
        style={{ left: rowMenu.left, top: rowMenu.top }}
        onPointerDown={e => e.stopPropagation()}
      >
        {onRelink && !rowMenu.item.valid && <button type="button" role="menuitem" onClick={() => {
          onRelink(rowMenu.item); setRowMenu(null);
        }}>重新关联本地歌曲</button>}
        {onOneShot && rowMenu.item.valid && (
          <button type="button" role="menuitem" onClick={() => { onOneShot(rowMenu.item); setRowMenu(null); }}>
            <Icon name="list-plus" size={14} /><span>一次性插播（下一首）</span>
          </button>
        )}
        {rowMenu.item.valid && (
          <button type="button" role="menuitem" onClick={() => {
            try {
              player.queueTrack(rowMenu.item.song, "next", true);
              showToast?.(`已设为下一首播放：《${rowMenu.item.song.name}》`);
            } catch {
              const added = player.addToCombinedQueue([rowMenu.item.song]);
              showToast?.(added ? `综合队列新增 1 首：《${rowMenu.item.song.name}》` : "综合队列已有此曲");
            }
            setRowMenu(null);
          }}>
            <Icon name="next" size={14} /><span>下一首播放</span>
          </button>
        )}
        {rowMenu.item.valid && (
          <button type="button" role="menuitem" onClick={() => {
            const added = player.addToCurrentQueue([rowMenu.item.song]);
            showToast?.(added ? `当前队列新增 1 首：《${rowMenu.item.song.name}》` : "当前队列已有此曲");
            setRowMenu(null);
          }}>
            <Icon name="plan" size={14} /><span>加入播放队列</span>
          </button>
        )}
        <button type="button" disabled={!rowMenu.item.valid} role="menuitem" onClick={() => { setSavingSongs([rowMenu.item.song]); setRowMenu(null); }}>
          <Icon name="plus" size={14} /><span>添加到其他歌单</span>
        </button>
        {!filterText.trim() && items.length > 1 && (onMoveDirection || onMove) && (
          <>
            <div className="mp-menu-sep" role="separator" />
            {(!isManualSort || rowMenu.index > 0) && onMoveDirection && (
              <button type="button" role="menuitem" onClick={() => { onMoveDirection([rowMenu.item.id], "top", !isManualSort); setRowMenu(null); }}>
                <Icon name="arrow-up-to-line" size={14} /><span>{isManualSort ? "置顶" : "置顶（切为手动序）"}</span>
              </button>
            )}
            {isManualSort && rowMenu.index > 0 && (
              <button type="button" role="menuitem" onClick={() => {
                if (onMove) onMove([rowMenu.item.id], true);
                else onMoveDirection?.([rowMenu.item.id], "up");
                setRowMenu(null);
              }}>
                <Icon name="arrow-up" size={14} /><span>上移</span>
              </button>
            )}
            {isManualSort && rowMenu.index < items.length - 1 && (
              <button type="button" role="menuitem" onClick={() => {
                if (onMove) onMove([rowMenu.item.id], false);
                else onMoveDirection?.([rowMenu.item.id], "down");
                setRowMenu(null);
              }}>
                <Icon name="arrow-down" size={14} /><span>下移</span>
              </button>
            )}
            {isManualSort && rowMenu.index < items.length - 1 && onMoveDirection && (
              <button type="button" role="menuitem" onClick={() => { onMoveDirection([rowMenu.item.id], "bottom"); setRowMenu(null); }}>
                <Icon name="arrow-down-to-line" size={14} /><span>置底</span>
              </button>
            )}
          </>
        )}
        <div className="mp-menu-sep" role="separator" />
        <button type="button" role="menuitem" className="is-danger" onClick={() => { onRemove(rowMenu.item); setRowMenu(null); }}>
          <Icon name="trash" size={14} /><span>{isFavoritesPlaylist ? "取消收藏" : "从歌单移除"}</span>
        </button>
      </div>,
      document.body,
    )}
    {savingSongs && <SaveSongsDialog songs={savingSongs} onClose={() => setSavingSongs(null)} />}
  </section>;
}
