import { useEffect, useMemo, useRef, useState } from "react";
import { LibraryDialog } from "./LibraryDialog";
import { TrackArtwork } from "./TrackArtwork";
import { MusicSourceIcon, MusicSourceTag } from "./MusicPlatformIcon";
import { indexLibraryTrack, libraryQuery } from "../../lib/music/librarySearch";
import { libraryTrack, listLibrary, type LibraryTrack } from "../../lib/music/library";
import { toSong } from "../../lib/music/bridge";
import { playlists } from "../../lib/music/playlists";
import { musicService } from "../../lib/music/service";
import { musicContext } from "../../lib/music/context";
import { musicSourceLabels, type Playlist, type Song, type SourceId } from "../../lib/music/types";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { useMusicFavorites } from "../../lib/music/favorites";
import { Icon } from "../../lib/icons";

type PickerSource = SourceId | "favorites";
const combinedSources: PickerSource[] = ["local", "favorites", "netease", "kugou", "qqmusic"];
const songKey = (song: Song) => song.source + ":" + song.id;

export function PlaylistSongPicker({ id, combined = false, existingKeys, onOpenAccounts, onClose, onAdded }: {
  id: string;
  combined?: boolean;
  existingKeys?: ReadonlySet<string>;
  onOpenAccounts?: (platform: "netease" | "kugou" | "qqmusic") => void;
  onClose: () => void;
  onAdded: (count: number) => void;
}) {
  const [tracks, setTracks] = useState<LibraryTrack[]>([]);
  const [source, setSource] = useState<PickerSource>("local");
  const [onlineMode, setOnlineMode] = useState<"search" | "playlists">("playlists");
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<Song[]>([]);
  const [searched, setSearched] = useState(false);
  const [onlinePlaylists, setOnlinePlaylists] = useState<Playlist[]>([]);
  const [activeOnlinePlaylist, setActiveOnlinePlaylist] = useState<Playlist | null>(null);
  const [playlistSongs, setPlaylistSongs] = useState<Song[]>([]);
  const [onlineLoading, setOnlineLoading] = useState(false);
  const [pickingWholeId, setPickingWholeId] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const [partial, setPartial] = useState<Song[]>([]);
  const [detailRange, setDetailRange] = useState<{ loaded: number; total: number } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [checked, setChecked] = useState(new Map<string, Song>());
  const [page, setPage] = useState(0);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [libraryError, setLibraryError] = useState("");
  const favorites = useMusicFavorites();
  const mounted = useRef(false), guard = useRef(false);
  const requests = useRef(new RequestScope());

  const isOnlinePlatform = source === "netease" || source === "kugou" || source === "qqmusic";

  useEffect(() => {
    mounted.current = true;
    void listLibrary().then(value => { if (mounted.current) setTracks(value.tracks); })
      .catch(cause => { if (mounted.current) setLibraryError(String(cause)); })
      .finally(() => { if (mounted.current) setLibraryLoading(false); });
    return () => { mounted.current = false; requests.current.cancel(); };
  }, []);

  const cancelSelection = () => {
    requests.current.cancel();
    setPickingWholeId(null); setOnlineLoading(false); setSearching(false);
    setSummary(""); setPartial([]); setDetailRange(null);
  };
  const describe = (pl: Playlist, detail: Awaited<ReturnType<typeof musicService.playlistDetail>>) => {
    const total = Math.max(pl.trackCount, detail.trackCount, detail.songs.length);
    const valid = detail.songs.filter(song => song.id && song.source === source);
    const unique = new Map(valid.map(song => [songKey(song), song]));
    const fresh = [...unique.values()].filter(song => !existingKeys?.has(songKey(song)) && !checked.has(songKey(song)));
    const incomplete = detail.complete === false || detail.songs.length < total;
    setSummary([pl.name, incomplete ? "平台仅返回部分歌曲" : "", "已读取 " + detail.songs.length + "/" + total + " 首",
      "失效 " + (detail.songs.length - valid.length), "重复或已选 " + (valid.length - fresh.length), "可新增 " + fresh.length, detail.notice].filter(Boolean).join(" · "));
    return { incomplete, total, loaded: detail.songs.length, fresh, songs: [...unique.values()] };
  };

  // 切到在线平台且在「我的在线歌单」时自动加载对应平台歌单
  useEffect(() => {
    if (!isOnlinePlatform || onlineMode !== "playlists") return;
    const pf = source;
    const scope = requests.current, request = scope.start();
    setOnlineLoading(true); setError(""); setActiveOnlinePlaylist(null); setPlaylistSongs([]);
    void musicService.playlists(pf, musicContext(scope, request))
      .then(items => { if (scope.isCurrent(request)) setOnlinePlaylists(items.map(row => ({ ...row, source: pf }))); })
      .catch(cause => { if (scope.isCurrent(request) && !(cause instanceof RequestCancelled)) setError(String(cause)); })
      .finally(() => { if (scope.isCurrent(request)) setOnlineLoading(false); });
  }, [source, isOnlinePlatform, onlineMode, reloadTick]);

  const openOnlinePlaylist = async (pl: Playlist) => {
    if (!isOnlinePlatform) return;
    const scope = requests.current, request = scope.start();
    setSummary(""); setPartial([]); setPickingWholeId(null);
    setActiveOnlinePlaylist(pl);
    setPlaylistSongs([]);
    setOnlineLoading(true);
    setError("");
    try {
      const detail = await musicService.playlistDetail(pl.id, musicContext(scope, request), source, pl.trackCount);
      if (scope.isCurrent(request)) {
        const info = describe(pl, detail);
        setDetailRange(info.incomplete ? { loaded: info.loaded, total: info.total } : null);
        setPlaylistSongs(info.songs);
      }
    } catch (cause) {
      if (scope.isCurrent(request) && !(cause instanceof RequestCancelled)) setError(String(cause));
    } finally {
      if (scope.isCurrent(request)) setOnlineLoading(false);
    }
  };

  /** 便捷整单勾选：一键把某张平台歌单里的全部新歌曲勾选进待添加列表。 */
  const pickWholeOnlinePlaylist = async (pl: Playlist) => {
    if (!isOnlinePlatform || busy || pickingWholeId) return;
    const scope = requests.current, request = scope.start();
    setSummary(""); setPartial([]); setPickingWholeId(pl.id);
    setError("");
    try {
      const detail = await musicService.playlistDetail(pl.id, musicContext(scope, request), source, pl.trackCount);
      if (scope.isCurrent(request)) {
        const { incomplete, fresh } = describe(pl, detail);
        if (incomplete) setPartial(fresh);
        else setVisibleChecked(fresh, true);
      }
    } catch (cause) {
      if (scope.isCurrent(request) && !(cause instanceof RequestCancelled)) setError(String(cause));
    } finally {
      if (scope.isCurrent(request)) setPickingWholeId(null);
    }
  };

  const searchIndex = useMemo(() => tracks.map(indexLibraryTrack), [tracks]);
  const filtered = useMemo(() => searchIndex.filter(libraryQuery(source === "local" ? query : "")), [searchIndex, source, query]);

  const localIds = useMemo(() => new Set(tracks.filter(t => t.availability === "available").map(t => t.id)), [tracks]);
  const visible = useMemo(() => {
    if (source === "local") {
      return filtered.slice(page * 100, (page + 1) * 100).map(({ track }) => ({
        song: toSong(libraryTrack(track)),
        available: track.availability === "available",
      }));
    }
    if (source === "favorites") {
      const kw = query.trim().toLowerCase();
      return favorites
        .map(item => item.song)
        .filter(song => !kw || song.name.toLowerCase().includes(kw) || song.artist.toLowerCase().includes(kw) || song.album.toLowerCase().includes(kw))
        .map(song => ({ song, available: song.source !== "local" || localIds.has(song.id) }));
    }
    if (onlineMode === "playlists") {
      const kw = query.trim().toLowerCase();
      return playlistSongs
        .filter(song => !kw || song.name.toLowerCase().includes(kw) || song.artist.toLowerCase().includes(kw) || song.album.toLowerCase().includes(kw))
        .map(song => ({ song, available: true }));
    }
    return remote.map(song => ({ song, available: true }));
  }, [source, onlineMode, filtered, favorites, page, playlistSongs, remote, query, localIds]);

  const setVisibleChecked = (songs: Song[], value: boolean) => setChecked(previous => {
    const next = new Map(previous);
    // Submit in source / checking order: "select all" follows the given songs
    // order and individually checked songs append in the order they were
    // picked. The backend prepends the submitted batch, so the playlist top
    // matches this order instead of reversing it.
    for (const song of songs) {
      const key = songKey(song);
      if (existingKeys?.has(key)) continue;
      if (!value) next.delete(key);
      else next.set(key, song);
    }
    return next;
  });

  const switchSource = (next: PickerSource) => {
    if (next === source || busy) return;
    cancelSelection();
    setSource(next); setPage(0); setRemote([]); setSearched(false); setSearching(false);
    setActiveOnlinePlaylist(null); setPlaylistSongs([]); setOnlinePlaylists([]); setError(""); setQuery("");
  };

  const searchOnline = async () => {
    if (!isOnlinePlatform || !query.trim() || busy) return;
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

  const loading = source === "local" ? libraryLoading : isOnlinePlatform ? (onlineMode === "playlists" ? onlineLoading : searching) : false;
  const showingOnlineListMenu = isOnlinePlatform && onlineMode === "playlists" && !activeOnlinePlaylist;
  const visibleAvailable = visible.filter(row => row.available && !existingKeys?.has(songKey(row.song))).map(row => row.song);
  const allVisible = visibleAvailable.length > 0 && visibleAvailable.every(song => checked.has(songKey(song)));

  return <LibraryDialog title="添加歌曲" locked={busy} onClose={onClose}>
    {combined && <div className="mp-playlist-actions playlist-picker-sources" role="group" aria-label="歌曲来源">
      {combinedSources.map(src => (
        <button
          key={src}
          type="button"
          className="music-source-pill"
          data-platform={src === "favorites" ? "combined" : src}
          disabled={busy}
          aria-pressed={source === src}
          onClick={() => switchSource(src)}
        >
          {src === "favorites" ? <Icon name="heart" size={13} /> : <MusicSourceIcon source={src} size={14} />}
          <span>{src === "local" ? "本地曲库" : src === "favorites" ? "综合收藏" : musicSourceLabels[src]}</span>
        </button>
      ))}
    </div>}

    {isOnlinePlatform && (
      <div className="playlist-picker-mode-bar">
        <div className="playlist-picker-mode" role="tablist" aria-label="在线选曲方式">
          <button type="button" role="tab" aria-selected={onlineMode === "playlists"} disabled={busy}
            onClick={() => { if (onlineMode === "playlists") return; cancelSelection(); setOnlineMode("playlists"); setError(""); setQuery(""); }}>我的{musicSourceLabels[source]}歌单</button>
          <button type="button" role="tab" aria-selected={onlineMode === "search"} disabled={busy}
            onClick={() => { cancelSelection(); setOnlineMode("search"); setActiveOnlinePlaylist(null); setError(""); }}>关键词搜索</button>
        </div>
        {onlineMode === "playlists" && !activeOnlinePlaylist && (
          <button type="button" className="btn btn-soft btn-sm" disabled={busy || loading} onClick={() => { cancelSelection(); setReloadTick(t => t + 1); }}>
            <Icon name="refresh" size={13} />刷新歌单
          </button>
        )}
      </div>
    )}

    {(!showingOnlineListMenu) && (
      <form className="playlist-picker-search" onSubmit={event => { event.preventDefault(); if (isOnlinePlatform && onlineMode === "search") void searchOnline(); }}>
        <input className="input"
          aria-label={source === "local" ? "搜索曲库歌曲" : source === "favorites" ? "筛选综合收藏" : activeOnlinePlaylist ? "筛选歌单内歌曲" : "搜索" + musicSourceLabels[source]}
          placeholder={
            source === "local" ? "搜索标题、歌手或专辑"
              : source === "favorites" ? "筛选综合收藏中的歌曲…"
              : activeOnlinePlaylist ? "在当前歌单内快速筛选…"
              : `搜索${musicSourceLabels[source]}歌曲或歌手…`
          }
          value={query} disabled={busy} onChange={event => { setQuery(event.target.value); setPage(0); }} />
        {isOnlinePlatform && onlineMode === "search" && (
          <button type="submit" className="btn btn-soft" disabled={busy || searching || !query.trim()}>搜索</button>
        )}
      </form>
    )}

    {isOnlinePlatform && onlineMode === "playlists" && activeOnlinePlaylist && (
      <div className="playlist-picker-breadcrumb">
        <button type="button" className="btn btn-soft btn-sm" onClick={() => { cancelSelection(); setActiveOnlinePlaylist(null); setPlaylistSongs([]); setError(""); setQuery(""); }}>
          <Icon name="arrow-l" size={14} /><span>返回歌单列表</span>
        </button>
        <strong title={activeOnlinePlaylist.name}>{activeOnlinePlaylist.name}</strong>
      </div>
    )}

    {summary && <div className="artist-notice" role="status">{summary}
      {partial.length > 0 && <button className="btn btn-soft btn-sm" type="button" disabled={busy} onClick={() => {
        setVisibleChecked(partial, true); setPartial([]);
      }}>仅勾选已读取的 {partial.length} 首新歌曲</button>}
    </div>}
    {loading && <p role="status">{source === "local" ? "读取本地曲库…" : onlineMode === "playlists" ? "读取平台歌单…" : "正在搜索…"}</p>}
    {(error || (source === "local" && libraryError)) && (
      <div role="alert" className="mp-error mp-picker-err">
        <span>{error || libraryError}</span>
        {isOnlinePlatform && onlineMode === "playlists" && (
          <span className="mp-picker-err-actions">
            {onOpenAccounts && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => { onClose(); onOpenAccounts(source); }}>
                登录{musicSourceLabels[source]}账号
              </button>
            )}
            <button type="button" className="btn btn-soft btn-sm" onClick={() => setOnlineMode("search")}>改用关键词搜索</button>
          </span>
        )}
      </div>
    )}

    {showingOnlineListMenu ? (
      <div className="mp-song-picker mp-picker-playlists">
        {onlinePlaylists.map(pl => (
          <div key={pl.id} className="mp-picker-playlist-card">
            <button type="button" className="mp-picker-playlist-row" disabled={busy} onClick={() => void openOnlinePlaylist(pl)}>
              <TrackArtwork song={{ source, id: pl.id, pic: pl.coverImgUrl ?? "" }} />
              <span className="mp-picker-playlist-copy"><strong>{pl.name}</strong><small>{pl.trackCount} 首</small></span>
              <Icon name="arrow-r" size={15} />
            </button>
            <button
              type="button"
              className="mp-picker-whole-btn"
              disabled={busy || !!pickingWholeId}
              title={`一键勾选「${pl.name}」全部歌曲`}
              onClick={() => void pickWholeOnlinePlaylist(pl)}
            >
              {pickingWholeId === pl.id ? "读取中…" : "整单勾选"}
            </button>
          </div>
        ))}
        {!loading && !error && !onlinePlaylists.length && (
          <p className="muted">该平台暂未读取到个人歌单（请确认已在音乐账号中登录，或切到「关键词搜索」直接搜歌添加）。</p>
        )}
      </div>
    ) : (
      <>
        {visibleAvailable.length > 0 && <label className="music-batch-toggle"><input type="checkbox" disabled={busy} checked={allVisible}
          onChange={event => setVisibleChecked(visibleAvailable, event.target.checked)} />{detailRange ? `仅选已读取（${visibleAvailable.length}/${detailRange.total}）` : `全选本页（${visibleAvailable.length}）`}</label>}
        <div className="mp-song-picker">{visible.map(({ song, available }) => {
          const key = songKey(song);
          const alreadyIn = !!existingKeys?.has(key);
          const isPicked = checked.has(key);
          return <label key={key} data-source={song.source} className={(isPicked ? "is-picked " : "") + (alreadyIn ? "is-existing" : "")}>
            <input type="checkbox"
              aria-label={song.name + " · " + (song.artist || "未知歌手") + (!available ? "（文件不可用）" : "")}
              disabled={busy || !available || alreadyIn}
              checked={alreadyIn || isPicked}
              onChange={event => setVisibleChecked([song], event.target.checked)} />
            <TrackArtwork song={song} />
            <span>{song.name} · {song.artist || "未知歌手"}{!available ? "（文件不可用）" : alreadyIn ? "（已在歌单）" : ""}</span>
            {combined && <MusicSourceTag source={song.source} />}
          </label>;
        })}</div>
        {!loading && !visible.length && (source === "local" || source === "favorites" || searched || activeOnlinePlaylist) && (
          <p>{source === "local" ? "没有匹配的歌曲，请先导入本地曲库。" : source === "favorites" ? "综合收藏为空或没有匹配曲目。" : "没有匹配的歌曲。"}</p>
        )}
        {source === "local" && filtered.length > 100 && <div className="mp-playlist-actions">
          <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
          <span>{page + 1} / {Math.ceil(filtered.length / 100)}</span>
          <button type="button" disabled={(page + 1) * 100 >= filtered.length} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
      </>
    )}
    <div className="modal-actions song-picker-footer">
      <span>已选 {checked.size} 首</span>
      <button className="btn btn-soft" type="button" disabled={busy} onClick={onClose}>取消</button>
      <button className="btn btn-primary" type="button" disabled={busy || !checked.size} onClick={() => void save()}>{busy ? "添加中…" : "加入歌单"}</button>
    </div>
  </LibraryDialog>;
}
