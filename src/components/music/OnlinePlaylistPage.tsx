import { useEffect, useMemo, useRef, useState } from "react";
import type { NeteasePlaylistDetail, Playlist, Song } from "../../lib/music/types";
import { musicService } from "../../lib/music/service";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import { neteaseArtworkUrl } from "../../lib/music/artwork";
import { player } from "../../lib/player";
import { playlists } from "../../lib/music/playlists";
import { OnlineSongList } from "./OnlineSongList";
import { MusicPlatformBadge } from "./MusicPlatformIcon";
import { MusicSortPopover } from "./MusicSortPopover";
import { SaveSongsDialog } from "./PlaylistContextMenu";
import { Icon } from "../../lib/icons";
import { favoriteKey, usePlayCounts } from "../../lib/music/favorites";
import { sortMusicItems, type MusicSortMode } from "../../lib/music/sort";

export function OnlinePlaylistPage({ playlist, active, onBack, showToast, backLabel = "我的歌单" }: {
  playlist: Playlist; active: boolean; onBack: () => void; showToast?: (text: string) => void; backLabel?: string;
}) {
  const source = playlist.source ?? "netease";
  const [detail, setDetail] = useState<NeteasePlaylistDetail | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [retry, setRetry] = useState(0);
  const [sortMode, setSortMode] = useState<MusicSortMode>("default");
  const [allowPartial, setAllowPartial] = useState(false);
  const [batch, setBatch] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [savingSongs, setSavingSongs] = useState<Song[] | null>(null);
  const [savingCombined, setSavingCombined] = useState(false);
  const playCounts = usePlayCounts();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!active) return;
    heading.current?.focus();
    const scope = new RequestScope(), id = scope.start();
    setLoading(true); setError(""); setDetail(null); setAllowPartial(false); setBatch(false); setChecked(new Set());
    void musicService.playlistDetail(playlist.id, musicContext(scope, id), source, playlist.trackCount)
      .then(value => { if (scope.isCurrent(id)) setDetail(value); })
      .catch(cause => { if (scope.isCurrent(id) && !(cause instanceof RequestCancelled)) setError(String(cause)); })
      .finally(() => { if (scope.isCurrent(id)) setLoading(false); });
    return () => scope.cancel();
  }, [playlist.id, active, retry, source, playlist.trackCount]);

  const rawSongs = detail?.songs ?? [];
  const songs = useMemo(
    () =>
      sortMusicItems(rawSongs, sortMode, {
        title: song => song.name,
        artist: song => song.artist,
        durationMs: song => song.durationMs,
        playCount: song => playCounts[favoriteKey(song)] ?? 0,
        readOnlyOnline: true,
      }),
    [rawSongs, sortMode, playCounts],
  );
  const allKeys = useMemo(() => songs.map(song => favoriteKey(song)), [songs]);
  const selectedSongs = useMemo(() => songs.filter(song => checked.has(favoriteKey(song))), [songs, checked]);
  const cover = neteaseArtworkUrl(detail?.coverImgUrl || playlist.coverImgUrl || songs.find(song => song.pic)?.pic || "");
  const total = Math.max(playlist.trackCount, detail?.trackCount ?? 0, songs.length);
  const partial = !!detail && (detail.complete === false || total > songs.length);
  const disabledPlay = loading || !!error || !songs.length || partial;
  const play = (index: number) => { if (!loading && !error && (!partial || allowPartial) && songs[index]) void player.setQueue(partial ? [songs[index]] : songs, partial ? 0 : index); };

  const saveAsNewCombined = async () => {
    if (savingCombined || !songs.length) return;
    setSavingCombined(true);
    try {
      const name = (detail?.name ?? playlist.name).trim() || "在线综合歌单";
      const result = await playlists.add(null, songs, name, true);
      if (result.persisted) {
        window.dispatchEvent(new Event("wb-playlists-changed"));
        showToast?.(`已存为综合歌单「${name}」（${result.added} 首）`);
      }
    } catch (cause) {
      showToast?.("保存综合歌单失败：" + String(cause));
    } finally {
      setSavingCombined(false);
    }
  };

  return <section className="artist-page online-playlist-page" data-platform={source} aria-label={source === "qqmusic" ? "QQ音乐歌单详情" : source === "kugou" ? "酷狗歌单详情" : "网易云歌单详情"} hidden={!active}>
    <div className="artist-navigation">
      <button onClick={onBack}>← 返回{backLabel}</button>
      <span>{source === "qqmusic" ? "QQ音乐" : source === "kugou" ? "酷狗音乐" : "网易云音乐"} · 歌单</span>
    </div>
    <div className="artist-page-content">
      <div className="artist-hero">
        <div className="playlist-cover">{cover ? <img src={cover} alt="歌单封面" /> : <span>♪</span>}</div>
        <div className="artist-intro">
          <div className="online-playlist-title-row">
            <h1 ref={heading} tabIndex={-1}>{detail?.name ?? playlist.name}</h1>
            <MusicPlatformBadge platform={source} />
          </div>
          <div className="artist-stats">
            <span>作者：{detail?.creator ?? "正在读取…"}</span>
            <span>{detail?.playCount == null ? "播放量暂未提供" : `播放量 ${detail.playCount.toLocaleString("zh-CN")}`}</span>
            <span>{detail?.trackCount ?? playlist.trackCount} 首</span>
          </div>
          <div className="local-playlist-primary">
            <button className="artist-play-all" data-platform={source} disabled={disabledPlay} onClick={() => play(0)}>
              <Icon name="play" size={16} />播放全部
            </button>
            <button type="button" className="local-playlist-add" disabled={disabledPlay} onClick={() => setSavingSongs(songs)}>
              <Icon name="plus" size={15} />加入现有歌单
            </button>
            <button type="button" className="local-playlist-add" disabled={disabledPlay || savingCombined} onClick={() => void saveAsNewCombined()}>
              <Icon name="sparkles" size={14} />{savingCombined ? "保存中…" : "存为新综合歌单"}
            </button>
            <button type="button" className="local-playlist-add" disabled={loading || !!error || !songs.length || (partial && !allowPartial)} aria-pressed={batch}
              onClick={() => { setBatch(v => !v); setChecked(new Set()); }}>
              <Icon name="list-checks" size={15} />{batch ? "退出批量" : "批量操作"}
            </button>
            <MusicSortPopover
              mode={sortMode}
              readOnlyOnline
              disabled={loading || !!error || !songs.length}
              ariaLabel="在线歌单排序方式"
              onSelect={setSortMode}
            />
          </div>
        </div>
      </div>
      {loading && <p className="artist-notice" role="status">正在读取完整歌单…</p>}
      {partial && <p role="status" className="artist-notice">平台仅返回部分歌曲，已读取 {songs.length}/{total} 首。{allowPartial ? "可单曲播放或批量选择已读取的歌曲。" : <button type="button" onClick={() => setAllowPartial(true)}>仅操作已读取的 {songs.length} 首</button>}</p>}
      {detail?.notice && <p className="artist-notice" role="status">{detail.notice}</p>}
      {error && <p className="artist-notice" role="alert">{error}<button onClick={() => setRetry(x => x + 1)}>重试</button></p>}
      {!loading && !error && !songs.length && <p className="artist-notice">该歌单是空的</p>}
      {batch && songs.length > 0 && (
        <div className="music-batch-actions mp-playlist-actions" role="group" aria-label="在线歌单批量操作">
          <label className="music-batch-toggle">
            <input type="checkbox" checked={allKeys.length > 0 && allKeys.every(k => checked.has(k))}
              onChange={e => setChecked(e.target.checked ? new Set(allKeys) : new Set())} />
            {partial ? "仅选已读取的 " + songs.length + "/" + total + " 首" : "全选"}
          </label>
          <span className="mp-batch-count">已选 {selectedSongs.length} 首</span>
          <button type="button" disabled={!selectedSongs.length} onClick={() => { void player.setQueue(selectedSongs, 0); setBatch(false); setChecked(new Set()); }}>播放所选</button>
          <button type="button" disabled={!selectedSongs.length} onClick={() => { player.insertOneShot(selectedSongs); showToast?.(`已一次性插播 ${selectedSongs.length} 首歌曲`); setBatch(false); setChecked(new Set()); }}>一次性插播</button>
          <button type="button" disabled={!selectedSongs.length} onClick={() => { const added = player.addToCurrentQueue(selectedSongs); showToast?.(`当前队列新增 ${added} 首，跳过重复 ${selectedSongs.length - added} 首`); setBatch(false); setChecked(new Set()); }}>加入队列</button>
          <button type="button" disabled={!selectedSongs.length} onClick={() => setSavingSongs(selectedSongs)}>添加到歌单</button>
        </div>
      )}
      {!loading && !error && (
        <OnlineSongList
          disabled={loading || !!error || (partial && !allowPartial)}
          songs={songs}
          label={`${playlist.name}的歌曲`}
          onPlay={play}
          showToast={showToast}
          batch={batch}
          checked={checked}
          onToggleCheck={(key, value) => setChecked(prev => {
            const next = new Set(prev);
            if (value) next.add(key); else next.delete(key);
            return next;
          })}
        />
      )}
    </div>
    {savingSongs && (
      <SaveSongsDialog
        songs={savingSongs}
        onClose={() => setSavingSongs(null)}
        onSaved={res => {
          showToast?.(`已添加 ${res.added} 首歌曲`);
          setBatch(false);
          setChecked(new Set());
        }}
      />
    )}
  </section>;
}
