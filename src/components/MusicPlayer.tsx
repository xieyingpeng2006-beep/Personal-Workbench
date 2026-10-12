import { BackgroundSurface, useBackgrounds } from "./Backgrounds";
import { TrackArtwork } from "./music/TrackArtwork";
import { useEffect, useRef, useState, type CSSProperties } from "react";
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
import { requestAddToPlaylist } from "../lib/music/playlists";
import { AlbumBackdrop } from "./music/CoverImage";

const SOURCES = [
  { key: "netease", label: "网易云" },
  { key: "kugou", label: "酷狗" },
  { key: "qqmusic", label: "QQ音乐" },
  { key: "local", label: "本地曲库" },
];

interface SearchState { kw: string; results: Song[]; searchErr: string; showResults: boolean; resultKeyword: string }
const emptySearch = (): SearchState => ({ kw: "", results: [], searchErr: "", showResults: false, resultKeyword: "" });

export function MusicPlayer(props: { open: boolean; onClose: () => void; onOpen?: () => void; showToast?: (message: string) => void }) {
  const root = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null), dock = useRef<HTMLDivElement | null>(null);
  usePlayerKeyboard(props.open, root);
  const song = usePlayerValue(() => player.displaySong);
  const { choices: backgrounds } = useBackgrounds();
  const coverUrl = usePlayerValue(() => player.coverUrl);
  const [source, setSource] = useState<SourceId>("netease");
  const [searchStates, setSearchStates] = useState<Record<SourceId, SearchState>>(() => ({ netease: emptySearch(), kugou: emptySearch(), qqmusic: emptySearch(), local: emptySearch() }));
  // Fast Refresh may retain a pre-QQ component state during a live upgrade.
  const { kw, results, searchErr, showResults, resultKeyword } = searchStates[source] ?? emptySearch();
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
  const [cookieNetease, setCookieNetease] = useState(false);
  const [cookieKugou, setCookieKugou] = useState(false);
  const [cookieQQ, setCookieQQ] = useState(false);
  const [cookieInputs, setCookieInputs] = useState({ netease: "", kugou: "", qqmusic: "" });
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
  const [cookieError, setCookieError] = useState("");
  const mounted = useRef(false);
  const accountEpoch = useRef({ netease: 0, kugou: 0, qqmusic: 0 });
  const accountBusy = useRef(false);
  const [savingAccount, setSavingAccount] = useState(false);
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
  const saveCookie = async (platform: "netease" | "kugou" | "qqmusic", cookie: string, clear = false) => {
    if (accountBusy.current) return;
    accountBusy.current = true; setSavingAccount(true);
    setCookieError("");
    try {
      const value = cookie.trim();
      if (clear) await musicService.clearAccount(platform);
      else await musicService.saveAccount(platform, value);
      accountEpoch.current[platform] = (accountEpoch.current[platform] ?? 0) + 1;
      if (!mounted.current) return;
      if (platform === "netease") {
        setCookieNetease(!!value);
        playlistRequests.current.cancel(); setPls(null); setShowPls(false); setPlsErr("");
      } else if (platform === "qqmusic") setCookieQQ(!!value);
      else setCookieKugou(!!value);
      searchRequests.current.cancel(); setSearching(false);
      setSearchStates(states => ({ ...states, [platform]: emptySearch() }));
      setCookieInputs(inputs => ({ ...inputs, [platform]: "" })); setShowCookie(false);
      props.showToast?.(clear ? "账号已清除" : "账号验证通过并已保存");
    } catch (error) {
      if (mounted.current) {
        const message = "账号保存失败：" + String(error);
        setCookieError(message); props.showToast?.(message);
      }
    }
    finally { accountBusy.current = false; if (mounted.current) setSavingAccount(false); }
  };
  useEffect(() => {
    const epoch = { ...accountEpoch.current };
    let active = true;
    const current = (platform: "netease" | "kugou" | "qqmusic") => active && mounted.current && epoch[platform] === accountEpoch.current[platform];
    musicService.accountStatus("netease").then((value) => { if (current("netease")) setCookieNetease(value.status === "configured"); }).catch((error) => { if (current("netease") && !(error instanceof RequestCancelled)) setCookieError("账号读取失败：" + String(error)); });
    musicService.accountStatus("kugou").then((value) => { if (current("kugou")) setCookieKugou(value.status === "configured"); }).catch((error) => { if (current("kugou") && !(error instanceof RequestCancelled)) setCookieError("账号读取失败：" + String(error)); });
    musicService.accountStatus("qqmusic").then(value => { if (current("qqmusic")) setCookieQQ(value.status === "configured"); }).catch(error => { if (current("qqmusic") && !(error instanceof RequestCancelled)) setCookieError("账号读取失败：" + String(error)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!kw.trim()) setShowResults(false);
  }, [kw]);

  const doSearch = async () => {
    if (!kw.trim()) return;
    const requestId = searchRequests.current.start();
    setSearching(true); setSearchErr("");
    try {
      const page = await musicService.search(sourceId(source), kw.trim(), musicContext(searchRequests.current, requestId));
      const r = page.items.map(toSong);
      if (!searchRequests.current.isCurrent(requestId)) return;
      playlistRequests.current.cancel();
      setResults(r); setShowResults(true); setShowPls(false); setShowList(false);
      updateSearch({ resultKeyword: kw.trim() });
      if (!r.length) setSearchErr("没有搜到结果");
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
    <div ref={root} className={"mp-mask" + (lyricsMode ? " mp-pure" : "") + (drawer ? " mp-with-drawer" : "") + (props.open ? "" : " hidden")}
      style={{ "--music-bar-height": `${barHeight}px` } as CSSProperties}>
      <BackgroundSurface target="player" active={props.open} pure={lyricsMode} />
      {lyricsMode && !backgrounds.player?.url && <AlbumBackdrop url={coverUrl} identity={`${song?.source}:${song?.id}`} />}
      <div className="mp-top">
        {cookieError && <div role="alert" style={{ color: "var(--text-1)" }}>{cookieError}</div>}
        <div className="mp-brand"><Icon name="star" size={18} />音乐</div>
        <div className="mp-tabs">
          {SOURCES.map((s) => (
            <button key={s.key} className={"mp-tab" + (source === s.key ? " on" : "")} onClick={() => setSource(sourceId(s.key))}>{s.label}</button>
          ))}
          <button className="mp-tab" onClick={event => { if (showPls) { playlistRequests.current.cancel(); setDrawer(null); } else { if (cookieNetease) void loadPls(event.currentTarget); else openDrawer("playlists", event.currentTarget); } }}>我的歌单</button>
          <button className={"mp-tab" + (cookieNetease ? " cookie-on" : "")} title="账号登录（网易云解锁 VIP / 酷狗提升直链成功率）"
            onClick={() => setShowCookie((v) => !v)}>
            账号
          </button>
        </div>
        {showCookie && (
          <div className="mp-cookie">
            <div className="mp-cookie-row">
              <span className="mp-cookie-plat">网易云</span>
              <span className={"mp-plat-tag" + (cookieNetease ? " on" : "")}>{cookieNetease ? "已配置" : "未配置"}</span>
              <input type="password" autoComplete="off" value={cookieInputs.netease} disabled={savingAccount}
                placeholder="网页版 Cookie 里的 MUSIC_U 值"
                onChange={(e) => setCookieInputs(inputs => ({ ...inputs, netease: e.target.value }))} />
              <button className="mp-go" disabled={savingAccount} onClick={() => void saveCookie("netease", cookieInputs.netease)}>{savingAccount ? "验证中…" : "保存"}</button>
              {cookieNetease && <button className="mp-go mp-cookie-clear" disabled={savingAccount} onClick={() => void saveCookie("netease", "", true)}>清除</button>}
            </div>
            <div className="mp-cookie-row">
              <span className="mp-cookie-plat">酷狗</span>
              <span className={"mp-plat-tag" + (cookieKugou ? " on" : "")}>{cookieKugou ? "已配置" : "未配置"}</span>
              <input type="password" autoComplete="off" value={cookieInputs.kugou} disabled={savingAccount}
                placeholder="酷狗网页版 Cookie（可选，提升直链成功率）"
                onChange={(e) => setCookieInputs(inputs => ({ ...inputs, kugou: e.target.value }))} />
              <button className="mp-go" disabled={savingAccount} onClick={() => void saveCookie("kugou", cookieInputs.kugou)}>{savingAccount ? "验证中…" : "保存"}</button>
              {cookieKugou && <button className="mp-go mp-cookie-clear" disabled={savingAccount} onClick={() => void saveCookie("kugou", "", true)}>清除</button>}
            </div>
            <div className="mp-cookie-row">
              <span className="mp-cookie-plat">QQ音乐</span>
              <span className={"mp-plat-tag" + (cookieQQ ? " on" : "")}>{cookieQQ ? "已配置" : "未配置"}</span>
              <input type="password" autoComplete="off" value={cookieInputs.qqmusic ?? ""} disabled={savingAccount}
                placeholder="QQ音乐完整 Cookie（uin / qqmusic_key）"
                onChange={e => setCookieInputs(inputs => ({ ...inputs, qqmusic: e.target.value }))} />
              <button className="mp-go" disabled={savingAccount} onClick={() => void saveCookie("qqmusic", cookieInputs.qqmusic ?? "")}>{savingAccount ? "验证中…" : "保存"}</button>
              {cookieQQ && <button className="mp-go mp-cookie-clear" disabled={savingAccount} onClick={() => void saveCookie("qqmusic", "", true)}>清除</button>}
            </div>
          </div>
        )}
        {source === "qqmusic" && <div className="mp-lyric-empty">完整搜索受限时显示官方候选歌曲；候选数量、时长和 VIP 信息可能不完整。</div>}
        {source !== "local" && <div className="mp-search">
          <input value={kw} placeholder={`搜索${SOURCES.find((s) => s.key === source)?.label ?? ""}歌曲…`}
            onChange={(e) => setKw(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") doSearch(); }} />
          <button className="mp-go" onClick={doSearch} disabled={searching}>{searching ? "…" : "搜"}</button>
        </div>}
        <button className={"mp-tab mp-full-toggle" + (lyricsMode ? " cookie-on" : "")} title="软件全屏（点歌词行可跳进度，Esc 退出）"
          onClick={toggleFull}>{lyricsMode ? "退出全屏" : "全屏"}</button>
        <button className="mp-close" aria-label="收起播放器" onClick={closePlayer}><Icon name="close" size={18} /></button>
      </div>

      {showResults && !lyricsMode && (
        <div className="mp-results">
          <div className="mp-results-head">
            <span>搜索结果{results.length ? `（${results.length}）` : ""}</span>
            <button onClick={() => setShowResults(false)} title="收起"><Icon name="close" size={14} /></button>
          </div>
          {searchErr && <div className="mp-lyric-empty">{searchErr}</div>}
          {searchErr && results.length > 0 && <div className="mp-lyric-hint">保留上次成功搜索：{resultKeyword}</div>}
          {results.map((s, i) => (
            <div className="mp-result" key={s.source + s.id + i} onContextMenu={event=>requestAddToPlaylist(event,s)} onDoubleClick={() => playResults(i)}>
              <TrackArtwork song={s} />
              <span className="mp-result-name" onClick={() => playResults(i)}>{s.name}{s.fee === 1 && <i className="mp-fee">VIP</i>}</span>
              <span className="mp-result-artist">{s.artist}</span>
              <span className="mp-result-album">{s.album}</span>
              <button onClick={() => { player.setQueue(results, i); }}><Icon name="play" size={13} /></button>
            </div>
          ))}
        </div>
      )}

      <div className="music-stage"><MusicSong full={lyricsMode} /></div>
      <LocalLibrary active={props.open && source === "local" && !lyricsMode} showToast={props.showToast} />
      <MusicError />
      <div ref={bar} className="mp-bar island-surface">
        <MusicProgress />
        <MusicControls onToggleList={trigger => { playlistRequests.current.cancel(); setShowResults(false); openDrawer("queue", trigger); }} />
        <button className="mp-bar-playlists" onClick={event => { if (showPls) { playlistRequests.current.cancel(); setDrawer(null); } else if (cookieNetease) void loadPls(event.currentTarget); else openDrawer("playlists", event.currentTarget); }}>歌单</button>
      </div>

      {drawer && <MusicDrawer title={showList ? "播放队列" : "我的歌单"} returnFocus={returnFocus.current}
        onClose={() => { playlistRequests.current.cancel(); setDrawer(null); }}>
      {showPls ? (<MyPlaylists>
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
}
