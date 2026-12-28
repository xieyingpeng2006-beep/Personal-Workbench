import { useSyncExternalStore } from "react";
import { hasPendingMusicWrites, retryMusicWrites, subscribeMusicWrites } from "../lib/music/storage";
import { useLocale } from "../lib/locale";
import { OnlinePlaylistPage } from "./music/OnlinePlaylistPage";
import { MusicPlatformBadge, MusicSourceIcon } from "./music/MusicPlatformIcon";

import type { Playlist } from "../lib/music/types";
import { MusicAccounts } from "./music/MusicAccounts";
import { useNeteaseLogin } from "../hooks/useNeteaseLogin";
import { useMusicAccounts, type AccountPlatform } from "../hooks/useMusicAccounts";
import { BackgroundSurface, useBackgrounds } from "./Backgrounds";
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { player, Song } from "../lib/player";
import { RequestCancelled, RequestScope } from "../lib/requests";
import { sourceId, toSong } from "../lib/music/bridge";
import { musicContext } from "../lib/music/context";
import { musicService } from "../lib/music/service";
import type { SourceId } from "../lib/music/types";
import { Icon } from "../lib/icons";
import { FEATURE_ICONS } from "../lib/constants";
import { usePlayerValue } from "../hooks/usePlayerValue";
import { usePlayerKeyboard } from "../hooks/usePlayerKeyboard";
import { usePlayerFullscreen } from "../hooks/usePlayerFullscreen";
import { MusicControls, MusicError, MusicProgress, MusicQueue, MusicSong } from "./music/PlayerParts";
import { LocalLibrary } from "./music/LocalLibrary";
import { MusicDrawer } from "./music/MusicDrawer";
import { useMeasuredHeight } from "../hooks/useMeasuredHeight";
import { PlatformPlaylists, type PlaylistScope } from "./music/PlatformPlaylists";
import { LocalPlaylists } from "./music/LocalPlaylists";
import type { LocalPlaylist } from "../lib/music/playlists";
import { PlaylistContextMenu } from "./music/PlaylistContextMenu";
import { AlbumBackdrop } from "./music/CoverImage";
import { MusicRhythm } from "./music/MusicRhythm";
import { LyricTimingControl, useLyricAdjustment } from "./music/LyricTimingControl";
import type { MusicRhythmMode } from "../hooks/useRhythmMode";
import { useRhythmArtwork } from "./music/useRhythmArtwork";
import { OnlineSongList } from "./music/OnlineSongList";
import { ArtistPage, ArtistAvatar, type ArtistPreview } from "./music/ArtistPage";
import "../styles/onlineMusic.css";
import "../styles/musicRhythm.css";

const SOURCES: { key: SourceId; label: string }[] = [
  { key: "netease", label: "网易云" },
  { key: "kugou", label: "酷狗" },
  { key: "qqmusic", label: "QQ音乐" },
  { key: "local", label: "本地曲库" },
];

interface SearchState { kw: string; results: Song[]; searchErr: string; showResults: boolean; resultKeyword: string; artists: ArtistPreview[]; artistNotice: string }
const emptySearch = (): SearchState => ({ kw: "", results: [], searchErr: "", showResults: false, resultKeyword: "", artists: [], artistNotice: "" });

export const MusicPlayer = memo(function MusicPlayer(props: {
  open: boolean;
  showDock?: boolean;
  rhythmMode?: MusicRhythmMode;
  onClose: () => void;
  onOpen?: () => void;
  showToast?: (message: string) => void;
}) {
  const { t: ui } = useLocale();
  const root = useRef<HTMLDivElement | null>(null);
  const top = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null), dock = useRef<HTMLDivElement | null>(null);
  const rhythmBackdrop = useRef<HTMLDivElement | null>(null);
  usePlayerKeyboard(props.open, root);
  const song = usePlayerValue(() => player.displaySong);
  const lyricIdentity = usePlayerValue(() => JSON.stringify([player.song?.source, player.song?.id]));
  const [lyricOffset, changeLyricOffset] = useLyricAdjustment(lyricIdentity, props.showToast);
  const playbackSource = usePlayerValue(() => player.queueSource);
  // Browsing another platform must not change the queue shown for the current track.
  const queueSource = song ? playbackSource : undefined;
  // 综合/临时队列每首歌都可能来自不同平台。是否停留在本地曲库浏览页需要显式记录，
  // 否则来源为 local 的混合队列会把正在播放的舞台切换成曲库列表。
  const [browsingLocal, setBrowsingLocal] = useState(() => player.queueSource === "local" && !player.mixedQueue);
  useEffect(() => {
    const onOpenStage = () => setBrowsingLocal(false);
    window.addEventListener("wb-music-open-stage", onOpenStage);
    return () => window.removeEventListener("wb-music-open-stage", onOpenStage);
  }, []);
  const activeQueue = usePlayerValue(() => player.activeSource);
  const songIdentity = song ? `${song.source}:${song.id}` : "";
  const { choices: backgrounds, defaultBackgrounds } = useBackgrounds();
  const coverUrl = usePlayerValue(() => player.coverUrl);
  const rhythmMode = props.rhythmMode ?? "album";
  const rhythmArtwork = useRhythmArtwork(rhythmMode === "album" && song && (props.open || props.showDock !== false) ? coverUrl : "");
  const rhythmEnabled = rhythmMode !== "off";
  const [source, setSource] = useState<SourceId>(() => player.queueSource);
  const [searchStates, setSearchStates] = useState<Record<SourceId, SearchState>>(() => ({ netease: emptySearch(), kugou: emptySearch(), qqmusic: emptySearch(), local: emptySearch() }));
  const { kw, results, searchErr, showResults, resultKeyword, artists, artistNotice } = searchStates[source] ?? emptySearch();
  const searchBox = useRef<HTMLDivElement>(null), searchPanel = useRef<HTMLDivElement>(null);
  const [selectedArtist, setSelectedArtist] = useState<ArtistPreview | null>(null);
  const [expandedArtists, setExpandedArtists] = useState(false);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [selectedLocalPlaylist, setSelectedLocalPlaylist] = useState<LocalPlaylist | null>(null);
  const [playlistSource, setPlaylistSource] = useState<PlaylistScope>(() => song ? playbackSource : "local");
  const [fullscreenPlaylist, setFullscreenPlaylist] = useState<{ kind: "online"; playlist: Playlist } | { kind: "local"; playlist: LocalPlaylist } | null>(null);
  const updateSearch = (patch: Partial<SearchState>) => setSearchStates(states => ({ ...states, [source]: { ...(states[source] ?? emptySearch()), ...patch } }));
  const setKw = (kw: string) => updateSearch({ kw, searchErr: "", showResults: false });
  const setResults = (results: Song[]) => updateSearch({ results });
  const setSearchErr = (searchErr: string) => updateSearch({ searchErr });
  const setShowResults = (showResults: boolean) => updateSearch({ showResults });
  const [searching, setSearching] = useState(false);
  const [drawer, setDrawer] = useState<"queue" | "playlists" | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const showList = drawer === "queue", showPls = drawer === "playlists";
  const setShowList = (open: boolean) => setDrawer(previous => open ? "queue" : previous === "queue" ? null : previous);
  const setShowPls = (open: boolean) => setDrawer(previous => open ? "playlists" : previous === "playlists" ? null : previous);
  const openDrawer = (kind: "queue" | "playlists", trigger?: HTMLElement) => {
    returnFocus.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setDrawer(previous => previous === kind ? null : kind);
  };
  const [showCookie, setShowCookie] = useState(false);
  const [accountPlatform, setAccountPlatform] = useState<AccountPlatform>("netease");
  const neteaseLogin = useNeteaseLogin(), kugouLogin = useNeteaseLogin("kugou"), qqLogin = useNeteaseLogin("qqmusic");
  const login = accountPlatform === "qqmusic" ? qqLogin : accountPlatform === "kugou" ? kugouLogin : neteaseLogin;
  const accounts = useMusicAccounts(props.open && showCookie, props.showToast);
  const onlineSource = source === "local" ? "netease" : source;
  const configured = accounts.statuses[onlineSource].configured;


  const [cookieInputs, setCookieInputs] = useState({ netease: "", kugou: "", qqmusic: "" });
  const { fullscreen: lyricsMode, error: fullscreenError, change: changeFullscreen } = usePlayerFullscreen(props.open);
  const hasSong = !!song;
  const lastPlayerEntry = useRef({ open: props.open, playbackSource, hasSong, mixed: player.mixedQueue, songIdentity });
  useLayoutEffect(() => {
    const mixed = player.mixedQueue;
    const previous = lastPlayerEntry.current;
    if (!props.open) {
      // 关闭期间仅更新 open 标记，保留上次打开时的 mixed/playbackSource 以便重开时准确检测变化。
      lastPlayerEntry.current = { ...previous, open: false };
      return;
    }
    lastPlayerEntry.current = { open: props.open, playbackSource, hasSong, mixed, songIdentity };
    if (!hasSong) return;
    // 仅当活动队列来源/混合状态发生变化时才处理导航；同一队列内切歌不改浏览页。
    if (previous.open && previous.hasSong && previous.playbackSource === playbackSource
      && previous.mixed === mixed) return;
    if (!previous.hasSong || previous.playbackSource !== playbackSource) {
      setPlaylistSource(scope => scope === "combined" ? scope : playbackSource);
    }
    const selectedPage = previous.open && (selectedPlaylist || selectedLocalPlaylist);
    if (mixed) {
      // 混合队列中切歌只更新歌曲、歌词与队列高亮：不改浏览来源，也不关闭当前歌单/歌手页。
      // 重新打开播放器保持关闭前所在页面，不重放导航。
      if (!previous.open) return;
      // 仅在“开始播放”（首曲或起播后歌曲变化）时落到 now-playing；一次性插播
      // 不改变当前歌曲时，仍保留用户正在浏览的本地曲库页面。
      if (!previous.hasSong || !previous.mixed) {
        const started = !previous.hasSong || previous.playbackSource !== playbackSource
          || previous.songIdentity !== songIdentity;
        if (started && !selectedPage) setBrowsingLocal(false);
      }
      return;
    }
    if (selectedPage) return;
    const leftMixed = previous.hasSong && previous.mixed;
    if (leftMixed) {
      // 回到纯单源队列时，恢复既有“跟随活动队列来源”的浏览行为。
      setBrowsingLocal(playbackSource === "local");
      if (source === playbackSource) return;
    } else if (source === playbackSource) {
      if (!previous.open && playbackSource === "local") setBrowsingLocal(true);
      return;
    }
    setSource(playbackSource);
    setBrowsingLocal(playbackSource === "local");
    setSelectedArtist(null);
    setSelectedPlaylist(null);
    setSelectedLocalPlaylist(null);
  }, [props.open, playbackSource, hasSong, source, selectedPlaylist, selectedLocalPlaylist, activeQueue, songIdentity]);
  const barHeight = useMeasuredHeight(bar, props.open);
  const topHeight = useMeasuredHeight(top, props.open);
  const dockVisible = !props.open && !!song && (props.showDock ?? true);
  const dockHeight = useMeasuredHeight(dock, dockVisible);
  useLayoutEffect(() => {
    if (!dockVisible) return;
    document.documentElement.style.setProperty("--wb-player-dock-height", `${dockHeight}px`);
    return () => { document.documentElement.style.removeProperty("--wb-player-dock-height"); };
  }, [dockVisible, dockHeight]);

  const searchRequests = useRef(new RequestScope());
  const playlistRequests = useRef(new RequestScope());
  const mounted = useRef(false);
  useEffect(() => musicService.onAccountChanged(platform => {
    if (platform === "local") return;
    searchRequests.current.cancel(); playlistRequests.current.cancel();
    setSearching(false); setShowPls(false);
    setSearchStates(states => ({ ...states, [platform]: emptySearch() }));
    setSelectedArtist(null); setSelectedPlaylist(null);
  }), []);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; searchRequests.current.cancel(); playlistRequests.current.cancel(); };
  }, []);
  useEffect(() => {
    searchRequests.current.cancel();
    setSearching(false);
    if (!props.open) { playlistRequests.current.cancel(); setDrawer(null); }
  }, [source, kw, props.open]);
  useEffect(() => {
    if (!props.open || !lyricsMode) setFullscreenPlaylist(null);
  }, [props.open, lyricsMode]);
  const saveCookie = async (platform: AccountPlatform, clear = false) => {
    const saved = await accounts.save(platform, cookieInputs[platform] ?? "", clear);
    if (!saved || !mounted.current) return;
    if (platform === "netease") {
      playlistRequests.current.cancel(); setShowPls(false);
    }
    searchRequests.current.cancel(); setSearching(false);
    setSearchStates(states => ({ ...states, [platform]: emptySearch() }));
    if (clear) setCookieInputs(inputs => ({ ...inputs, [platform]: "" }));
  };
  useEffect(() => {
    if (!kw.trim()) setShowResults(false);
  }, [kw]);

  useEffect(() => {
    if (!showResults || !props.open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !searchPanel.current?.contains(event.target) && !searchBox.current?.contains(event.target)) setShowResults(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setShowResults(false); event.preventDefault(); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape, true); };
  }, [showResults, props.open, source]);

  const doSearch = async (force = false) => {
    if (!kw.trim()) return;
    setSelectedLocalPlaylist(null);
    if (!force && resultKeyword === kw.trim() && !searchErr) { setShowResults(true); return; }
    const requestId = searchRequests.current.start();
    setSearching(true); setSearchErr("");
    setSelectedPlaylist(null); setSelectedArtist(null);
    setExpandedArtists(false);
    updateSearch({ artists: [], artistNotice: "" });
    try {
      const page = await musicService.search(sourceId(source), kw.trim(), musicContext(searchRequests.current, requestId));
      const r = page.items.map(toSong);
      if (!searchRequests.current.isCurrent(requestId)) return;
      playlistRequests.current.cancel();
      setResults(r); setShowResults(true); setShowPls(false); setShowList(false);
      updateSearch({ resultKeyword: kw.trim() });
      if (!r.length) setSearchErr("没有搜到结果");
      // Artist enrichment is optional and never discards a successful song search.
      if (source !== "local") void (async () => {
        const ctx = musicContext(searchRequests.current, requestId);
        try {
          const matches = await musicService.searchArtists(kw.trim(), ctx, source);
          if (!searchRequests.current.isCurrent(requestId)) return;
          if (!Array.isArray(matches)) throw new Error("歌手搜索暂不可用");
          updateSearch({ artists: matches.map(artist => ({ artist })) });
          if (matches.length && !r.length) setSearchErr("");
          const previews = await Promise.all(matches.map(async (artist, index) => {
            if (index > 0) return { artist };
            try { return { artist, songs: await musicService.artistSongs(artist.id, ctx, source, artist.name) }; }
            catch (error) { if (error instanceof RequestCancelled) throw error; return { artist, error: "热门歌曲暂未加载，可进入主页重试" }; }
          }));
          if (searchRequests.current.isCurrent(requestId)) updateSearch({ artists: previews });
        } catch (error) {
          if (searchRequests.current.isCurrent(requestId) && !(error instanceof RequestCancelled)) updateSearch({ artistNotice: "歌手搜索暂不可用，单曲结果仍可使用" });
        }
      })();
    } catch (e) {
      if (searchRequests.current.isCurrent(requestId) && !(e instanceof RequestCancelled)) { setSearchErr(String(e)); setShowResults(true); }
    } finally {
      if (searchRequests.current.isCurrent(requestId)) setSearching(false);
    }
  };

  const playResults = (i: number) => { player.setQueue(results, i); setShowResults(false); };

  const loadPls = (trigger?: HTMLElement, platform: PlaylistScope = playlistSource === "combined" ? "combined" : queueSource ?? "local") => {
    searchRequests.current.cancel(); setSearching(false); setShowResults(false);
    setPlaylistSource(platform);
    openDrawer("playlists", trigger);
  };
  const openPl = (playlist: Playlist) => {
    if (lyricsMode) {
      setFullscreenPlaylist({ kind: "online", playlist });
      return;
    }
    setBrowsingLocal(false);
    setSelectedLocalPlaylist(null);
    playlistRequests.current.cancel(); setSelectedArtist(null); setShowResults(false);
    setSource(playlist.source ?? "netease"); setSelectedPlaylist(playlist); setDrawer(null);
  };

  const toggleFull = () => changeFullscreen(!lyricsMode);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented && !drawer
        && props.open && !document.querySelector('[aria-modal="true"]')) void changeFullscreen(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [drawer, props.open, changeFullscreen]);
  const closePlayer = async () => {
    if (!await changeFullscreen(false)) return;
    searchRequests.current.cancel(); playlistRequests.current.cancel();
    setDrawer(null); setShowCookie(false);
    props.onClose();
  };

  const unsaved = useSyncExternalStore(subscribeMusicWrites, hasPendingMusicWrites);
  const stageHidden = !lyricsMode && !!(selectedLocalPlaylist || ((selectedArtist || selectedPlaylist) && source !== "local"));
  // 来源为 local 但用户并未浏览曲库（例如综合歌单快速播放的 now-playing）时，
  // 仍使用常规播放舞台，不渲染本地曲库。
  // 队列被清空（没有正在播放的歌曲）时仍回到旧的本地曲库页面。
  const localPage = source === "local" && (browsingLocal || !hasSong || !!selectedLocalPlaylist);
  const localLibraryActive = props.open && !lyricsMode && !selectedLocalPlaylist && localPage;
  return createPortal(<>
    {dockVisible && song && <div ref={dock} className="player-dock island-surface" aria-label={ui("全局播放控制", "Playback controls")} style={rhythmArtwork}>
      {rhythmEnabled && <MusicRhythm />}
      <button className="player-dock-song" onClick={props.onOpen} title={ui("打开正在播放", "Open now playing")}><strong>{song.name}</strong><span>{song.artist}</span></button>
      <div className="player-dock-progress"><MusicProgress /></div>
      <MusicControls compact onToggleList={trigger => { props.onOpen?.(); openDrawer("queue", trigger); }} />
    </div>}
    <div ref={root} data-player-backdrop={defaultBackgrounds[lyricsMode ? "player_fullscreen" : "player"]}
      className={"mp-mask" + (lyricsMode ? " mp-pure" : localPage ? " mp-local" : "") + (props.open ? "" : " hidden")}
      style={{ ...rhythmArtwork, "--music-bar-height": `${barHeight}px`, "--music-top-height": `${topHeight}px` } as CSSProperties}>
      <BackgroundSurface key={lyricsMode ? "fullscreen" : "normal"} target={lyricsMode ? "player_fullscreen" : "player"} active={props.open} />
      {lyricsMode && defaultBackgrounds.player_fullscreen === "curves" && !backgrounds.player_fullscreen?.url &&
        <AlbumBackdrop url={coverUrl} identity={`${song?.source}:${song?.id}`} />}
      {props.open && rhythmEnabled && <div ref={rhythmBackdrop} className="mp-rhythm-background" aria-hidden="true" />}
      <div className="mp-top" ref={top}>
        <button className="mp-close" type="button" title={ui("返回主界面", "Return to workspace")} onClick={closePlayer}><Icon name="arrow-l" size={18} />{ui("返回", "Back")}</button>
        {fullscreenError && <div role="alert">{fullscreenError}</div>}
        <div className="mp-brand"><Icon name={FEATURE_ICONS.music} size={18} />{ui("音乐", "Music")}</div>
        <div className="mp-tabs">
          {SOURCES.map((s) => (
            <button key={s.key} type="button" data-platform={s.key} aria-pressed={source === s.key}
              className={"mp-tab music-source-pill" + (source === s.key ? " on" : "")}
              onClick={() => { setSelectedLocalPlaylist(null); setSelectedArtist(null); setSelectedPlaylist(null); setSource(s.key); setBrowsingLocal(s.key === "local"); }}>
              <MusicSourceIcon source={s.key} /><span>{s.label}</span>
            </button>
          ))}
          <button className="mp-tab" aria-expanded={showPls} onClick={event => { if (showPls) { playlistRequests.current.cancel(); setDrawer(null); } else { loadPls(event.currentTarget); } }}>{ui("我的歌单", "My playlists")}</button>
          <button className={"mp-tab" + (configured ? " cookie-on" : "")} title={`${SOURCES.find(s => s.key === onlineSource)?.label}账号配置`}
            onClick={() => { setAccountPlatform(onlineSource); setShowCookie(v => !v); }}>
            {ui("账号", "Accounts")}
          </button>
        </div>
        {props.open && showCookie && <MusicAccounts platform={accountPlatform} onPlatform={setAccountPlatform} statuses={accounts.statuses} busy={accounts.busy} inputs={cookieInputs}
          accountError={accounts.error} login={login.state} onOpenLogin={() => { void login.open(); }} onCancelLogin={() => { void login.cancel(); }} onClose={() => setShowCookie(false)}
          onInput={(platform, value) => setCookieInputs(inputs => ({ ...inputs, [platform]: value }))}
          onSave={(platform, clear) => { void saveCookie(platform, clear); }} onVerify={platform => { void accounts.verify(platform); }} />}
        {source !== "local" && <div className="mp-search" ref={searchBox}>
          <input value={kw} placeholder={`搜索${SOURCES.find((s) => s.key === source)?.label ?? ""}歌曲…`}
            onChange={(e) => setKw(e.target.value)}
            onClick={() => { if (resultKeyword || searchErr) setShowResults(true); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void doSearch(); }} />
          <button className="mp-go" onClick={() => void doSearch(true)} disabled={searching}>{searching ? "…" : ui("搜", "Search")}</button>
        </div>}
        <button className={"mp-tab mp-full-toggle" + (lyricsMode ? " cookie-on" : "")} title={ui("软件全屏（点歌词行可跳进度，Esc 退出）", "Fullscreen (click lyrics to seek, Esc to exit)")}
          onClick={toggleFull}>{lyricsMode ? ui("退出全屏", "Exit fullscreen") : ui("全屏", "Fullscreen")}</button>
        {props.open && song && !stageHidden && <LyricTimingControl key={lyricIdentity} offset={lyricOffset} onChange={changeLyricOffset} />}
      </div>

      {showResults && !lyricsMode && (
        <div ref={searchPanel} className="mp-results online-search-results" role="region" aria-label={ui("在线搜索结果", "Online results")}>
          <div className="mp-results-head">
            <div className="online-search-heading">
              <span>{ui("搜索结果", "Search results")}{results.length ? `（${results.length}）` : ""}</span>
              {source !== "local" && <MusicPlatformBadge platform={source} />}
              {results.length > 0 && (
                <button type="button" className="mp-results-play-all" onClick={() => playResults(0)}>
                  <Icon name="play" size={13} /><span>{ui("播放全部", "Play all")}</span>
                </button>
              )}
            </div>
            <button onClick={() => setShowResults(false)} title={ui("收起", "Collapse")}><Icon name="close" size={14} /></button>
          </div>
          <div className="online-search-body">
          {source === "qqmusic" && results.length > 0 && results.every(song => !song.durationMs && !song.album && !song.pic) && <p className="artist-notice">{ui("当前仅取得官方候选歌曲；可重新验证 QQ 音乐账号后再搜索，或进入歌手主页查看更多作品。", "Showing official matches. Verify your QQ Music account again or open the artist page for more tracks.")}</p>}
          {searchErr && <div className="mp-lyric-empty">{searchErr}</div>}
          {searchErr && results.length > 0 && <div className="mp-lyric-hint">{ui("保留上次成功搜索：", "Last successful search:")}{resultKeyword}</div>}
          {artistNotice && <p className="artist-notice">{artistNotice}</p>}
          {artists.slice(0, expandedArtists ? artists.length : 1).map((preview, index) => <div className="artist-search-card" key={preview.artist.id}>
            <ArtistAvatar artist={preview.artist} /><div><span className="artist-eyebrow">{ui("歌手", "Artist")}</span><strong>{preview.artist.name}</strong>
              <p>{preview.error || (preview.songs ? `${source === "kugou" ? "匹配作品" : "热门歌曲"} ${preview.songs.length} 首 · ${preview.songs.slice(0, 2).map(song => song.name).join(" / ")}` : index === 0 ? "正在加载热门歌曲…" : "进入主页查看歌曲")}</p></div>
            <button onClick={() => { setSelectedLocalPlaylist(null); setSelectedPlaylist(null); setSelectedArtist(preview); setShowResults(false); setDrawer(null); }}>{ui("进入歌手主页", "Open artist page")}</button>
          </div>)}
          {artists.length > 1 && <button className="artist-expand" aria-expanded={expandedArtists} onClick={() => setExpandedArtists(value => !value)}>
            {expandedArtists ? ui("收起其他同名歌手 ∧", "Hide other artists with this name ∧") : `展开其他 ${artists.length - 1} 个同名歌手 ∨`}
          </button>}
          <OnlineSongList songs={results} label={ui("在线搜索歌曲列表", "Online tracks")} onPlay={playResults} showToast={props.showToast} />
          </div>
        </div>
      )}

      {selectedArtist && source !== "local" && <ArtistPage source={source} key={`${source}:${selectedArtist.artist.id}`} preview={selectedArtist} active={props.open && !lyricsMode}
        onBack={() => { setSelectedArtist(null); setShowResults(true); searchBox.current?.querySelector("input")?.focus(); }} showToast={props.showToast} />}
      {selectedPlaylist && source !== "local" && <OnlinePlaylistPage key={`${source}:${selectedPlaylist.id}`} playlist={selectedPlaylist} active={props.open && !lyricsMode} backLabel="我的歌单"
        onBack={() => { setSelectedPlaylist(null); loadPls(undefined, playlistSource); }} showToast={props.showToast} />}
      {selectedLocalPlaylist && props.open && !lyricsMode && <LocalPlaylists key={selectedLocalPlaylist.id} initialPlaylist={selectedLocalPlaylist} showToast={props.showToast}
        onOpenAccounts={pf => { setAccountPlatform(pf); setShowCookie(true); }}
        onBack={() => { setSelectedLocalPlaylist(null); setDrawer("playlists"); }} />}
      {unsaved && <div role="alert" className="mp-error mp-error-bar">音乐收藏、排序或播放记录未能写入本机，部分修改仅本次有效。<button onClick={retryMusicWrites}>重试保存</button></div>}
      <div className="music-stage" hidden={stageHidden}>
        <MusicSong full={lyricsMode} localLayout={localPage} visible={props.open && !stageHidden} lyricOffset={lyricOffset} />
      </div>
      <LocalLibrary active={localLibraryActive} showToast={props.showToast} />
      <MusicError onOpenAccounts={pf => { setAccountPlatform(pf); setShowCookie(true); }} />
      <div ref={bar} className="mp-bar island-surface">
        {props.open && rhythmEnabled && <MusicRhythm background={rhythmBackdrop} />}
        <MusicProgress />
        <MusicControls onToggleList={trigger => { playlistRequests.current.cancel(); setShowResults(false); openDrawer("queue", trigger); }} />
        <button className="mp-bar-playlists" aria-expanded={showPls} onClick={event => { if (showPls) { playlistRequests.current.cancel(); setDrawer(null); } else loadPls(event.currentTarget); }}>{ui("歌单", "Playlist")}</button>
      </div>

      {props.open && <>
        <MusicDrawer open={showPls} side="left" title={ui("我的歌单", "My playlists")} returnFocus={returnFocus.current} restoreFocus={drawer === null}
          onClose={() => { playlistRequests.current.cancel(); setShowPls(false); }} onExited={() => setFullscreenPlaylist(null)}>
          {fullscreenPlaylist && lyricsMode ? (
            fullscreenPlaylist.kind === "online"
              ? <OnlinePlaylistPage playlist={fullscreenPlaylist.playlist} active={props.open} onBack={() => setFullscreenPlaylist(null)} showToast={props.showToast} />
              : <LocalPlaylists initialPlaylist={fullscreenPlaylist.playlist} onOpenAccounts={pf => { setAccountPlatform(pf); setShowCookie(true); }} onBack={() => setFullscreenPlaylist(null)} showToast={props.showToast} />
          ) : (
            <PlatformPlaylists initialSource={playlistSource} onSourceChange={setPlaylistSource} onOpen={openPl}
              onOpenAccounts={pf => { setAccountPlatform(pf); setShowCookie(true); }}
              onOpenLocal={playlist => {
              if (lyricsMode) {
                setFullscreenPlaylist({ kind: "local", playlist });
                return;
              }
              // 打开歌单详情页期间置 browsingLocal 为 true，返回抽屉并关闭后保持在本地曲库；
              // 起播综合歌单时由 LocalPlaylists 派发 wb-music-open-stage 切回舞台。
              searchRequests.current.cancel(); setSearching(false); setShowResults(false); setSelectedArtist(null); setSelectedPlaylist(null);
              setSource("local");
              setBrowsingLocal(true);
              setSelectedLocalPlaylist(playlist); setDrawer(null);
            }} showToast={props.showToast} />
          )}
        </MusicDrawer>
        <MusicDrawer open={showList} side="right" title={ui("播放队列", "Play queue")} returnFocus={returnFocus.current} restoreFocus={drawer === null}
          onClose={() => setShowList(false)}>
          <MusicQueue open onClose={() => setShowList(false)} source={queueSource ?? source} embedded />
        </MusicDrawer>
      </>}
    </div><PlaylistContextMenu showToast={props.showToast} /></>,
    document.body,
  );
});
