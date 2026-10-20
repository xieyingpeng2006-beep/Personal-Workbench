import { MusicAccounts } from "./music/MusicAccounts";
import { useNeteaseLogin } from "../hooks/useNeteaseLogin";
import { useMusicAccounts, type AccountPlatform } from "../hooks/useMusicAccounts";
import { BackgroundSurface, useBackgrounds } from "./Backgrounds";
import { TrackArtwork } from "./music/TrackArtwork";
import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { player, Song } from "../lib/player";
import { RequestCancelled, RequestScope } from "../lib/requests";
import { sourceId, toSong } from "../lib/music/bridge";
import { musicContext } from "../lib/music/context";
import { musicService } from "../lib/music/service";
import type { SourceId } from "../lib/music/types";
import { Icon } from "../lib/icons";
import { usePlayerValue } from "../hooks/usePlayerValue";
import { usePlayerKeyboard } from "../hooks/usePlayerKeyboard";
import { MusicControls, MusicError, MusicProgress, MusicQueue, MusicSong } from "./music/PlayerParts";
import { LocalLibrary } from "./music/LocalLibrary";
import { MusicDrawer } from "./music/MusicDrawer";
import { useMeasuredHeight } from "../hooks/useMeasuredHeight";
import { MyPlaylists } from "./music/LocalPlaylists";
import { PlaylistContextMenu } from "./music/PlaylistContextMenu";
import { AlbumBackdrop } from "./music/CoverImage";
import { OnlineSongList } from "./music/OnlineSongList";
import { ArtistPage, ArtistAvatar, type ArtistPreview } from "./music/ArtistPage";
import "../styles/onlineMusic.css";

const SOURCES = [
  { key: "netease", label: "网易云" },
  { key: "local", label: "本地曲库" },
];

interface SearchState { kw: string; results: Song[]; searchErr: string; showResults: boolean; resultKeyword: string; artists: ArtistPreview[]; artistNotice: string }
const emptySearch = (): SearchState => ({ kw: "", results: [], searchErr: "", showResults: false, resultKeyword: "", artists: [], artistNotice: "" });

export const MusicPlayer = memo(function MusicPlayer(props: { open: boolean; onClose: () => void; onOpen?: () => void; showToast?: (message: string) => void }) {
  const root = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null), dock = useRef<HTMLDivElement | null>(null);
  usePlayerKeyboard(props.open, root);
  const song = usePlayerValue(() => player.displaySong);
  const { choices: backgrounds } = useBackgrounds();
  const coverUrl = usePlayerValue(() => player.coverUrl);
  const [source, setSource] = useState<SourceId>("netease");
  const [searchStates, setSearchStates] = useState<Record<SourceId, SearchState>>(() => ({ netease: emptySearch(), local: emptySearch() }));
  const { kw, results, searchErr, showResults, resultKeyword, artists, artistNotice } = searchStates[source] ?? emptySearch();
  const searchBox = useRef<HTMLDivElement>(null), searchPanel = useRef<HTMLDivElement>(null);
  const [selectedArtist, setSelectedArtist] = useState<ArtistPreview | null>(null);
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
  const login = useNeteaseLogin();
  const accounts = useMusicAccounts(props.open && showCookie, props.showToast);
  const cookieNetease = accounts.statuses.netease.configured ?? !["unconfigured", "unsupported"].includes(accounts.statuses.netease.status);


  const [cookieInputs, setCookieInputs] = useState({ netease: "" });
  const [lyricsMode, setLyricsMode] = useState(false);
  const [pls, setPls] = useState<{ id: string; name: string; trackCount: number; coverImgUrl?: string }[] | null>(null);
  const [plsErr, setPlsErr] = useState("");
  const barHeight = useMeasuredHeight(bar, props.open);
  const dockHeight = useMeasuredHeight(dock, !props.open && !!song);
  useEffect(() => {
    if (props.open || !song) return;
    // Reserve the measured capsule plus its 40px bottom gap and 16px content clearance.
    document.documentElement.style.setProperty("--wb-player-dock-height", `${dockHeight + 56}px`);
    return () => { document.documentElement.style.removeProperty("--wb-player-dock-height"); };
  }, [props.open, !!song, dockHeight]);

  const searchRequests = useRef(new RequestScope());
  const playlistRequests = useRef(new RequestScope());
  const mounted = useRef(false);
  useEffect(() => musicService.onAccountChanged(platform => {
    if (platform !== "netease") return;
    searchRequests.current.cancel(); playlistRequests.current.cancel();
    setSearching(false); setPls(null); setShowPls(false); setPlsErr("");
    setSearchStates(states => ({ ...states, netease: emptySearch() }));
    setSelectedArtist(null);
  }), []);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; searchRequests.current.cancel(); playlistRequests.current.cancel(); };
  }, []);
  useEffect(() => {
    searchRequests.current.cancel();
    setSearching(false);
    playlistRequests.current.cancel(); setShowPls(false);
    if (!props.open) { playlistRequests.current.cancel(); setShowPls(false); }
  }, [source, kw, props.open]);
  const saveCookie = async (platform: AccountPlatform, clear = false) => {
    const saved = await accounts.save(platform, cookieInputs[platform] ?? "", clear);
    if (!saved || !mounted.current) return;
    if (platform === "netease") {
      playlistRequests.current.cancel(); setPls(null); setShowPls(false); setPlsErr("");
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
    if (!force && resultKeyword === kw.trim() && !searchErr) { setShowResults(true); return; }
    const requestId = searchRequests.current.start();
    setSearching(true); setSearchErr("");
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
      if (source === "netease") void (async () => {
        const ctx = musicContext(searchRequests.current, requestId);
        try {
          const matches = await musicService.searchArtists(kw.trim(), ctx);
          if (!searchRequests.current.isCurrent(requestId)) return;
          if (!Array.isArray(matches)) throw new Error("歌手搜索暂不可用");
          updateSearch({ artists: matches.map(artist => ({ artist })) });
          if (matches.length && !r.length) setSearchErr("");
          const previews = await Promise.all(matches.map(async artist => {
            try { return { artist, songs: await musicService.artistSongs(artist.id, ctx) }; }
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

  const loadPls = async (trigger?: HTMLElement) => {
    if (drawer !== "playlists") returnFocus.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    searchRequests.current.cancel(); setSearching(false);
    const requestId = playlistRequests.current.start();
    setShowPls(true); setShowResults(false); setShowList(false); setPlsErr(""); setPls(null);
    try {
      const r = await musicService.playlists("netease", musicContext(playlistRequests.current, requestId));
      if (!playlistRequests.current.isCurrent(requestId)) return;
      setPls(r.map((x) => ({ id: String(x.id), name: x.name, trackCount: x.trackCount, coverImgUrl: x.coverImgUrl })));
    } catch (e) { if (playlistRequests.current.isCurrent(requestId) && !(e instanceof RequestCancelled)) setPlsErr(String(e)); }
  };
  const openPl = async (pid: string) => {
    const requestId = playlistRequests.current.start();
    try {
      const tracks = await musicService.playlistTracks("netease", pid, musicContext(playlistRequests.current, requestId));
      const songs = tracks.map(toSong);
      if (!playlistRequests.current.isCurrent(requestId)) return;
      if (!songs.length) { setPlsErr("该歌单是空的"); return; }
      player.setQueue(songs, 0); setShowPls(false);
    } catch (e) { if (playlistRequests.current.isCurrent(requestId) && !(e instanceof RequestCancelled)) setPlsErr(String(e)); }
  };

  /* 真·软件全屏（APP9 需求2）：Fullscreen API，不只是换布局 */
  const toggleFull = async () => {
    const next = !lyricsMode;
    setLyricsMode(next);
    try {
      if (next && !document.fullscreenElement) await document.documentElement.requestFullscreen();
      if (!next && document.fullscreenElement) await document.exitFullscreen();
    } catch { /* 用户拒绝或环境不支持时仅切布局 */ }
  };
  useEffect(() => {
    const sync = () => { if (!document.fullscreenElement) setLyricsMode(false); };
    document.addEventListener("fullscreenchange", sync);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented && !drawer
        && !document.querySelector('[aria-modal="true"]')) setLyricsMode(false);
    };
    window.addEventListener("keydown", escape);
    return () => { document.removeEventListener("fullscreenchange", sync); window.removeEventListener("keydown", escape); };
  }, [drawer]);
  const closePlayer = async () => {
    if (lyricsMode) {
      setLyricsMode(false);
      try { if (document.fullscreenElement) await document.exitFullscreen(); } catch { /* ignore */ }
    }
    searchRequests.current.cancel(); playlistRequests.current.cancel();
    setDrawer(null); setShowCookie(false);
    props.onClose();
  };

  return createPortal(<>
    {!props.open && song && <div ref={dock} className="player-dock island-surface" aria-label="全局播放控制">
      <button className="player-dock-song" onClick={props.onOpen} title="打开正在播放"><strong>{song.name}</strong><span>{song.artist}</span></button>
      <div className="player-dock-progress"><MusicProgress /></div>
      <MusicControls onToggleList={trigger => { props.onOpen?.(); openDrawer("queue", trigger); }} />
    </div>}
    <div ref={root} className={"mp-mask" + (lyricsMode ? " mp-pure" : source === "local" ? " mp-local" : "") + (drawer ? " mp-with-drawer" : "") + (props.open ? "" : " hidden")}
      style={{ "--music-bar-height": `${barHeight}px` } as CSSProperties}>
      <BackgroundSurface target="player" active={props.open} pure={lyricsMode} />
      {lyricsMode && !backgrounds.player?.url && <AlbumBackdrop url={coverUrl} identity={`${song?.source}:${song?.id}`} />}
      <div className="mp-top">
        {accounts.error && !showCookie && <div role="alert" style={{ color: "var(--text-1)" }}>{accounts.error}</div>}
        <div className="mp-brand"><Icon name="star" size={18} />音乐</div>
        <div className="mp-tabs">
          {SOURCES.map((s) => (
            <button key={s.key} className={"mp-tab" + (source === s.key ? " on" : "")} onClick={() => setSource(sourceId(s.key))}>{s.label}</button>
          ))}
          <button className="mp-tab" onClick={event => { if (showPls) { playlistRequests.current.cancel(); setDrawer(null); } else { if (cookieNetease) void loadPls(event.currentTarget); else openDrawer("playlists", event.currentTarget); } }}>我的歌单</button>
          <button className={"mp-tab" + (cookieNetease ? " cookie-on" : "")} title="网易云账号配置"
            onClick={() => setShowCookie((v) => !v)}>
            账号
          </button>
        </div>
        {props.open && showCookie && <MusicAccounts statuses={accounts.statuses} busy={accounts.busy} inputs={cookieInputs}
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
        <button className="mp-close" aria-label="收起播放器" onClick={closePlayer}><Icon name="close" size={18} /></button>
      </div>

      {showResults && !lyricsMode && (
        <div ref={searchPanel} className="mp-results online-search-results" role="region" aria-label="在线搜索结果">
          <div className="mp-results-head">
            <span>搜索结果{results.length ? `（${results.length}）` : ""}</span>
            <button onClick={() => setShowResults(false)} title="收起"><Icon name="close" size={14} /></button>
          </div>
          {searchErr && <div className="mp-lyric-empty">{searchErr}</div>}
          {searchErr && results.length > 0 && <div className="mp-lyric-hint">保留上次成功搜索：{resultKeyword}</div>}
          {artistNotice && <p className="artist-notice">{artistNotice}</p>}
          {artists.map(preview => <div className="artist-search-card" key={preview.artist.id}>
            <ArtistAvatar artist={preview.artist} /><div><span className="artist-eyebrow">歌手</span><strong>{preview.artist.name}</strong>
              <p>{preview.error || (preview.songs ? `热门歌曲 ${preview.songs.length} 首 · ${preview.songs.slice(0, 2).map(song => song.name).join(" / ")}` : "正在加载热门歌曲…")}</p></div>
            <button onClick={() => { setSelectedArtist(preview); setShowResults(false); setDrawer(null); }}>进入歌手主页</button>
          </div>)}
          <OnlineSongList songs={results} label="在线搜索歌曲列表" onPlay={playResults} showToast={props.showToast} />
        </div>
      )}

      {selectedArtist && source === "netease" && <ArtistPage key={selectedArtist.artist.id} preview={selectedArtist} active={props.open && !lyricsMode}
        onBack={() => { setSelectedArtist(null); setShowResults(true); searchBox.current?.querySelector("input")?.focus(); }} showToast={props.showToast} />}
      <div className="music-stage" hidden={!!selectedArtist && source === "netease" && !lyricsMode}><MusicSong full={lyricsMode} localLayout={source === "local"} /></div>
      <LocalLibrary active={props.open && source === "local" && !lyricsMode} showToast={props.showToast} />
      <MusicError />
      <div ref={bar} className="mp-bar island-surface">
        <MusicProgress />
        <MusicControls onToggleList={trigger => { playlistRequests.current.cancel(); setShowResults(false); openDrawer("queue", trigger); }} />
        <button className="mp-bar-playlists" onClick={event => { if (showPls) { playlistRequests.current.cancel(); setDrawer(null); } else if (cookieNetease) void loadPls(event.currentTarget); else openDrawer("playlists", event.currentTarget); }}>歌单</button>
      </div>

      {drawer && <MusicDrawer title={showList ? "播放队列" : "我的歌单"} returnFocus={returnFocus.current}
        onClose={() => { playlistRequests.current.cancel(); setDrawer(null); }}>
      {showPls ? (<MyPlaylists showToast={props.showToast}>
        <div className="mp-pls-sheet">
          <div className="mp-list-head">网易云歌单<span className="mp-list-tools">{cookieNetease && <button onClick={() => void loadPls()} title="刷新歌单"><Icon name="refresh" size={13} /></button>}</span></div>
          <div className="mp-list-body">
            {!cookieNetease && <div className="mp-lyric-empty">配置网易云账号后可查看歌单</div>}
            {cookieNetease && !pls && !plsErr && <div className="mp-lyric-empty">正在加载歌单…</div>}
            {plsErr && <div className="mp-lyric-empty">{plsErr}</div>}
            {pls && pls.map((x) => (
              <div className="mp-list-item" key={x.id} onClick={() => openPl(x.id)}>
                <span className="mp-list-name"><TrackArtwork song={{source:"netease",id:x.id,pic:x.coverImgUrl??""}} /><span>{x.name}</span></span>
                <span className="mp-list-artist">{x.trackCount} 首</span>
              </div>
            ))}
            {pls && !pls.length && <div className="mp-lyric-empty">账号下没有歌单</div>}
          </div>
        </div>
      </MyPlaylists>) : <MusicQueue open={showList} onClose={() => setShowList(false)} source={source} embedded />}
      </MusicDrawer>}
    </div><PlaylistContextMenu /></>,
    document.body,
  );
});
