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
import { PlatformPlaylists } from "./music/PlatformPlaylists";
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

export const MusicPlayer = memo(function MusicPlayer(props: { open: boolean; showDock?: boolean; rhythmMode?: MusicRhythmMode; onClose: () => void; onOpen?: () => void; showToast?: (message: string) => void }) {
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
  const [playlistSource, setPlaylistSource] = useState<SourceId>(() => song ? playbackSource : "local");
  const [fullscreenPlaylist, setFullscreenPlaylist] = useState<Playlist | null>(null);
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
  const lastPlayerEntry = useRef({ open: props.open, playbackSource, hasSong });
  useLayoutEffect(() => {
    const previous = lastPlayerEntry.current;
    lastPlayerEntry.current = { open: props.open, playbackSource, hasSong };
    if (!props.open || !hasSong || (previous.open && previous.hasSong && previous.playbackSource === playbackSource)) return;
    if (!previous.hasSong || previous.playbackSource !== playbackSource) {
      setPlaylistSource(playbackSource);
      setFullscreenPlaylist(playlist => playlist && (playlist.source ?? "netease") === playbackSource ? playlist : null);
    }
    if (source === playbackSource) return;
    setSource(playbackSource);
    setSelectedArtist(null);
    setSelectedPlaylist(null);
    setSelectedLocalPlaylist(null);
  }, [props.open, playbackSource, hasSong, source]);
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

  const loadPls = (trigger?: HTMLElement, platform: SourceId = queueSource ?? "local") => {
    searchRequests.current.cancel(); setSearching(false); setShowResults(false);
    setPlaylistSource(platform);
    openDrawer("playlists", trigger);
  };
  const openPl = (playlist: Playlist) => {
    if (lyricsMode) {
      setPlaylistSource(playlist.source ?? "netease");
      setFullscreenPlaylist(playlist);
      return;
    }
    setSelectedLocalPlaylist(null);
    playlistRequests.current.cancel(); setSelectedArtist(null); setShowResults(false);
    setPlaylistSource(playlist.source ?? "netease");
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

  const stageHidden = !lyricsMode && !!(selectedLocalPlaylist || ((selectedArtist || selectedPlaylist) && source !== "local"));
  return createPortal(<>
    {dockVisible && song && <div ref={dock} className="player-dock island-surface" aria-label="全局播放控制" style={rhythmArtwork}>
      {rhythmEnabled && <MusicRhythm />}
      <button className="player-dock-song" onClick={props.onOpen} title="打开正在播放"><strong>{song.name}</strong><span>{song.artist}</span></button>
      <div className="player-dock-progress"><MusicProgress /></div>
      <MusicControls onToggleList={trigger => { props.onOpen?.(); openDrawer("queue", trigger); }} />
    </div>}
    <div ref={root} data-player-backdrop={defaultBackgrounds[lyricsMode ? "player_fullscreen" : "player"]}
      className={"mp-mask" + (lyricsMode ? " mp-pure" : source === "local" ? " mp-local" : "") + (props.open ? "" : " hidden")}
      style={{ ...rhythmArtwork, "--music-bar-height": `${barHeight}px`, "--music-top-height": `${topHeight}px` } as CSSProperties}>
      <BackgroundSurface key={lyricsMode ? "fullscreen" : "normal"} target={lyricsMode ? "player_fullscreen" : "player"} active={props.open} />
      {lyricsMode && defaultBackgrounds.player_fullscreen === "curves" && !backgrounds.player_fullscreen?.url &&
        <AlbumBackdrop url={coverUrl} identity={`${song?.source}:${song?.id}`} />}
      {props.open && rhythmEnabled && <div ref={rhythmBackdrop} className="mp-rhythm-background" aria-hidden="true" />}
      <div className="mp-top" ref={top}>
        <button className="mp-close" type="button" title="返回主界面" onClick={closePlayer}><Icon name="arrow-l" size={18} />返回</button>
        {fullscreenError && <div role="alert">{fullscreenError}</div>}
        {accounts.error && !showCookie && <div role="alert" style={{ color: "var(--text-1)" }}>{accounts.error}</div>}
        <div className="mp-brand"><Icon name={FEATURE_ICONS.music} size={18} />音乐</div>
        <div className="mp-tabs">
          {SOURCES.map((s) => (
            <button key={s.key} type="button" data-platform={s.key} aria-pressed={source === s.key}
              className={"mp-tab music-source-pill" + (source === s.key ? " on" : "")}
              onClick={() => { setSelectedLocalPlaylist(null); setSelectedArtist(null); setSelectedPlaylist(null); setSource(s.key); }}>
              <MusicSourceIcon source={s.key} /><span>{s.label}</span>
            </button>
          ))}
          <button className="mp-tab" aria-expanded={showPls} onClick={event => { if (showPls) { playlistRequests.current.cancel(); setDrawer(null); } else { loadPls(event.currentTarget); } }}>我的歌单</button>
          <button className={"mp-tab" + (configured ? " cookie-on" : "")} title={`${SOURCES.find(s => s.key === onlineSource)?.label}账号配置`}
            onClick={() => { setAccountPlatform(onlineSource); setShowCookie(v => !v); }}>
            账号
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
          <button className="mp-go" onClick={() => void doSearch(true)} disabled={searching}>{searching ? "…" : "搜"}</button>
        </div>}
        <button className={"mp-tab mp-full-toggle" + (lyricsMode ? " cookie-on" : "")} title="软件全屏（点歌词行可跳进度，Esc 退出）"
          onClick={toggleFull}>{lyricsMode ? "退出全屏" : "全屏"}</button>
        {props.open && song && !stageHidden && <LyricTimingControl key={lyricIdentity} offset={lyricOffset} onChange={changeLyricOffset} />}
      </div>

      {showResults && !lyricsMode && (
        <div ref={searchPanel} className="mp-results online-search-results" role="region" aria-label="在线搜索结果">
          <div className="mp-results-head">
            <div className="online-search-heading"><span>搜索结果{results.length ? `（${results.length}）` : ""}</span>{source !== "local" && <MusicPlatformBadge platform={source} />}</div>
            <button onClick={() => setShowResults(false)} title="收起"><Icon name="close" size={14} /></button>
          </div>
          <div className="online-search-body">
          {source === "qqmusic" && results.length > 0 && results.every(song => !song.durationMs && !song.album && !song.pic) && <p className="artist-notice">当前仅取得官方候选歌曲；可重新验证 QQ 音乐账号后再搜索，或进入歌手主页查看更多作品。</p>}
          {searchErr && <div className="mp-lyric-empty">{searchErr}</div>}
          {searchErr && results.length > 0 && <div className="mp-lyric-hint">保留上次成功搜索：{resultKeyword}</div>}
          {artistNotice && <p className="artist-notice">{artistNotice}</p>}
          {artists.slice(0, expandedArtists ? artists.length : 1).map((preview, index) => <div className="artist-search-card" key={preview.artist.id}>
            <ArtistAvatar artist={preview.artist} /><div><span className="artist-eyebrow">歌手</span><strong>{preview.artist.name}</strong>
              <p>{preview.error || (preview.songs ? `${source === "kugou" ? "匹配作品" : "热门歌曲"} ${preview.songs.length} 首 · ${preview.songs.slice(0, 2).map(song => song.name).join(" / ")}` : index === 0 ? "正在加载热门歌曲…" : "进入主页查看歌曲")}</p></div>
            <button onClick={() => { setSelectedLocalPlaylist(null); setSelectedPlaylist(null); setSelectedArtist(preview); setShowResults(false); setDrawer(null); }}>进入歌手主页</button>
          </div>)}
          {artists.length > 1 && <button className="artist-expand" aria-expanded={expandedArtists} onClick={() => setExpandedArtists(value => !value)}>
            {expandedArtists ? "收起其他同名歌手 ∧" : `展开其他 ${artists.length - 1} 个同名歌手 ∨`}
          </button>}
          <OnlineSongList songs={results} label="在线搜索歌曲列表" onPlay={playResults} showToast={props.showToast} />
          </div>
        </div>
      )}

      {selectedArtist && source !== "local" && <ArtistPage source={source} key={`${source}:${selectedArtist.artist.id}`} preview={selectedArtist} active={props.open && !lyricsMode}
        onBack={() => { setSelectedArtist(null); setShowResults(true); searchBox.current?.querySelector("input")?.focus(); }} showToast={props.showToast} />}
      {selectedPlaylist && source !== "local" && <OnlinePlaylistPage key={`${source}:${selectedPlaylist.id}`} playlist={selectedPlaylist} active={props.open && !lyricsMode} backLabel="我的歌单"
        onBack={() => { setSelectedPlaylist(null); loadPls(undefined, selectedPlaylist.source ?? source); }} showToast={props.showToast} />}
      {selectedLocalPlaylist && props.open && !lyricsMode && <LocalPlaylists key={selectedLocalPlaylist.id} initialPlaylist={selectedLocalPlaylist} showToast={props.showToast}
        onBack={() => { setSelectedLocalPlaylist(null); setPlaylistSource("local"); setDrawer("playlists"); }} />}
      <div className="music-stage" hidden={stageHidden}>
        <MusicSong full={lyricsMode} localLayout={source === "local"} visible={props.open && !stageHidden} lyricOffset={lyricOffset} />
      </div>
      <LocalLibrary active={props.open && source === "local" && !lyricsMode && !selectedLocalPlaylist} showToast={props.showToast} />
      <MusicError />
      <div ref={bar} className="mp-bar island-surface">
        {props.open && rhythmEnabled && <MusicRhythm background={rhythmBackdrop} />}
        <MusicProgress />
        <MusicControls onToggleList={trigger => { playlistRequests.current.cancel(); setShowResults(false); openDrawer("queue", trigger); }} />
        <button className="mp-bar-playlists" aria-expanded={showPls} onClick={event => { if (showPls) { playlistRequests.current.cancel(); setDrawer(null); } else loadPls(event.currentTarget); }}>歌单</button>
      </div>

      {props.open && <>
        <MusicDrawer open={showPls} side="left" title="我的歌单" returnFocus={returnFocus.current} restoreFocus={drawer === null}
          onClose={() => { playlistRequests.current.cancel(); setShowPls(false); }} onExited={() => setFullscreenPlaylist(null)}>
          {fullscreenPlaylist && lyricsMode ? (
            <OnlinePlaylistPage playlist={fullscreenPlaylist} active={props.open} onBack={() => setFullscreenPlaylist(null)} showToast={props.showToast} />
          ) : (
            <PlatformPlaylists key={playlistSource} initialSource={playlistSource} onOpen={openPl} onOpenLocal={lyricsMode ? undefined : playlist => {
              searchRequests.current.cancel(); setSearching(false); setShowResults(false); setSelectedArtist(null); setSelectedPlaylist(null);
              setSource("local"); setPlaylistSource("local"); setSelectedLocalPlaylist(playlist); setDrawer(null);
            }} showToast={props.showToast} />
          )}
        </MusicDrawer>
        <MusicDrawer open={showList} side="right" title="播放队列" returnFocus={returnFocus.current} restoreFocus={drawer === null}
          onClose={() => setShowList(false)}>
          <MusicQueue open onClose={() => setShowList(false)} source={queueSource ?? source} embedded />
        </MusicDrawer>
      </>}
    </div><PlaylistContextMenu /></>,
    document.body,
  );
});
