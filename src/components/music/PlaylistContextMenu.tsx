import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LibraryDialog } from "./LibraryDialog";
import { RequestScope, RequestCancelled } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import { playlists, type LocalPlaylist, type PlaylistCommit } from "../../lib/music/playlists";
import { isDbReady } from "../../lib/db";
import { player } from "../../lib/player";
import { addMusicFavorites, isMusicFavorite, toggleMusicFavorite, useMusicFavorites } from "../../lib/music/favorites";
import { Icon } from "../../lib/icons";
import { TrackArtwork } from "./TrackArtwork";
import type { Song } from "../../lib/music/types";

export function SaveSongsDialog({ songs, onlyCombined = false, onClose, onSaved }: {
  songs: Song[];
  onlyCombined?: boolean;
  onClose: () => void;
  onSaved?: (result: PlaylistCommit) => void;
}) {
  const [list, setList] = useState<LocalPlaylist[]>([]);
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const hasOnline = songs.some(song => song.source !== "local");
  const [combined, setCombined] = useState(onlyCombined || hasOnline);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const favorites = useMusicFavorites();
  const mounted = useRef(false), guard = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const scope = new RequestScope(), request = scope.start();
    void playlists.list(musicContext(scope, request))
      .then(rows => { if (scope.isCurrent(request)) setList(rows); })
      .catch(cause => { if (scope.isCurrent(request) && !(cause instanceof RequestCancelled)) setError(String(cause)); })
      .finally(() => { if (scope.isCurrent(request)) setLoading(false); });
    return () => { mounted.current = false; scope.cancel(); };
  }, []);

  const commitToPlaylist = async (targetId: string | null, targetName: string | null, createCombined: boolean) => {
    if (guard.current || !songs.length) return;
    if (!targetId && !targetName?.trim()) return;
    guard.current = true; setBusy(true); setError("");
    try {
      const result = await playlists.add(targetId, songs, targetName, createCombined);
      if (!result.persisted) throw Error("后端未确认添加成功");
      window.dispatchEvent(new Event("wb-playlists-changed"));
      if (mounted.current) { onSaved?.(result); onClose(); }
    } catch (cause) { if (mounted.current) setError(String(cause)); }
    finally { guard.current = false; if (mounted.current) setBusy(false); }
  };

  const save = async () => {
    await commitToPlaylist(id || null, id ? null : name, !id && (onlyCombined || combined));
  };

  const quickAddFavorites = () => {
    const added = addMusicFavorites(songs);
    onSaved?.({ id: "__combined_favorites__", added, duplicates: songs.length - added, skipped: 0, persisted: true });
    onClose();
  };

  const visibleQuickPlaylists = onlyCombined ? list.filter(row => row.combined === true) : list;

  return <LibraryDialog title={onlyCombined ? "保存为综合歌单" : "添加到歌单"} locked={busy} onClose={onClose}>
    <p className="mp-save-summary">{songs.length === 1 ? songs[0].name + " · " + (songs[0].artist || "未知歌手") : "已选 " + songs.length + " 首歌曲"}</p>
    {hasOnline && !onlyCombined && (
      <p className="mp-save-tip">包含在线曲目时，加入本地歌单或新建歌单将自动支持跨平台综合混编。</p>
    )}
    {!onlyCombined && (
      <div className="mp-quick-playlist-list" role="group" aria-label="快捷添加到歌单">
        <button type="button" className="mp-quick-playlist-item is-fav" disabled={busy} onClick={quickAddFavorites}>
          <span className="mp-quick-playlist-icon"><Icon name="heart" size={16} /></span>
          <span className="mp-quick-playlist-copy"><strong>综合收藏</strong><small>{favorites.length} 首 · 跨平台收藏</small></span>
          <span className="mp-quick-playlist-action">一键加入</span>
        </button>
        {visibleQuickPlaylists.slice(0, 6).map(row => (
          <button key={row.id} type="button" className="mp-quick-playlist-item" disabled={busy}
            onClick={() => void commitToPlaylist(row.id, null, false)}>
            <TrackArtwork song={row.artwork ?? undefined} />
            <span className="mp-quick-playlist-copy">
              <strong>{row.name}</strong>
              <small>{row.track_count} 首{row.combined ? " · 综合歌单" : " · 本地歌单"}</small>
            </span>
            <span className="mp-quick-playlist-action">加入</span>
          </button>
        ))}
      </div>
    )}
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <select className="input" aria-label="选择歌单" disabled={busy || loading} value={id} onChange={event => setId(event.target.value)}>
        <option value="">新建歌单</option>
        {(!onlyCombined ? [false, true] : [true]).map(type => <optgroup key={String(type)} label={type ? "综合歌单" : "本地歌单"}>
          {list.filter(row => (row.combined === true) === type).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
        </optgroup>)}
      </select>
      {!id && <div className="playlist-save-fields">
        {!onlyCombined && <select className="input" aria-label="新歌单类型" disabled={busy} value={combined ? "combined" : "local"}
          onChange={event => setCombined(event.target.value === "combined")}><option value="local">本地歌单</option><option value="combined">综合歌单</option></select>}
        <input className="input" aria-label="新歌单名称" placeholder="输入新歌单名称…" maxLength={100} value={name} disabled={busy} onChange={event => setName(event.target.value)} />
      </div>}
      {loading && <p role="status">读取歌单中…</p>}
      {error && <div role="alert" className="mp-error">{error}</div>}
      <div className="modal-actions">
        <button className="btn btn-soft" type="button" disabled={busy} onClick={onClose}>取消</button>
        <button className="btn btn-primary" type="submit" disabled={busy || loading || (!id && !name.trim())}>{onlyCombined ? "保存" : "添加"}</button>
      </div>
    </form>
  </LibraryDialog>;
}

export function PlaylistContextMenu({ showToast }: { showToast?: (message: string) => void } = {}) {
  const [menu, setMenu] = useState<{ song: Song; x: number; y: number; remove?: () => void } | null>(null);
  const [song, setSong] = useState<Song | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuRef = useRef(menu); menuRef.current = menu;
  useEffect(() => {
    const context = (event: Event) => { if (isDbReady()) setMenu((event as CustomEvent).detail); };
    const close = () => setMenu(null);
    const key = (event: KeyboardEvent) => { if (menuRef.current && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } };
    window.addEventListener("wb-song-context", context);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("wb-song-context", context);
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  useEffect(() => { if (menu) menuButton.current?.focus(); }, [menu]);
  return createPortal(<>
    {menu && <div role="menu" className="mp-song-menu" style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 210)), top: Math.max(8, Math.min(menu.y, window.innerHeight - (menu.remove ? 236 : 196))) }}
      onPointerDown={event => event.stopPropagation()}>
      <button ref={menuButton} role="menuitem" onClick={() => { player.insertOneShot([menu.song]); showToast?.(`已一次性插播《${menu.song.name}》（播完自动出队）`); setMenu(null); }}>一次性插播（下一首）</button>
      <button role="menuitem" onClick={() => {
        try {
          player.queueTrack(menu.song, "next", true);
          showToast?.(`已设为下一首播放：《${menu.song.name}》`);
        } catch {
          const added = player.addToCombinedQueue([menu.song]);
          showToast?.(added ? `综合队列新增 1 首：《${menu.song.name}》` : "综合队列已有此曲");
        }
        setMenu(null);
      }}>下一首播放</button>
      <button role="menuitem" onClick={() => { toggleMusicFavorite(menu.song); setMenu(null); }}>{isMusicFavorite(menu.song) ? "取消收藏" : "收藏到综合收藏"}</button>
      <button role="menuitem" onClick={() => { setSong(menu.song); setMenu(null); }}>添加到歌单</button>
      <button role="menuitem" onClick={() => {
        const added = player.addToCombinedQueue([menu.song]);
        showToast?.(added ? `综合队列新增 1 首：《${menu.song.name}》` : "综合队列已有此曲");
        setMenu(null);
      }}>加入综合队列</button>
      {menu.remove && <button role="menuitem" className="is-danger" onClick={() => { menu.remove?.(); setMenu(null); }}>从曲库移除</button>}
    </div>}
    {song && <SaveSongsDialog songs={[song]} onClose={() => setSong(null)} />}
  </>, document.body);
}
