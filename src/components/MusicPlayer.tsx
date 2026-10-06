import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { player, parseLrc, fmtTime, Song } from "../lib/player";
import { RequestScope } from "../lib/requests";
import { Icon } from "../lib/icons";

const SOURCES = [
  { key: "netease", label: "网易云" },
  { key: "kugou", label: "酷狗" },
];

function usePlayer() {
  const [, setV] = useState(0);
  useEffect(() => player.sub(() => setV((v) => v + 1)), []);
  return player;
}

export function MusicPlayer(props: { open: boolean; onClose: () => void }) {
  const p = usePlayer();
  const [source, setSource] = useState("netease");
  const [kw, setKw] = useState("");
  const [results, setResults] = useState<Song[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState("");
  const [showList, setShowList] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [showCookie, setShowCookie] = useState(false);
  const [cookieNetease, setCookieNetease] = useState(false);
  const [cookieKugou, setCookieKugou] = useState(false);
  const [cookieInput, setCookieInput] = useState("");
  const [cookieTarget, setCookieTarget] = useState<"netease" | "kugou">("netease");
  const [lyricsMode, setLyricsMode] = useState(false);
  const [showPls, setShowPls] = useState(false);
  const [pls, setPls] = useState<{ id: string; name: string; trackCount: number }[] | null>(null);
  const [plsErr, setPlsErr] = useState("");
  const lyricBox = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const searchRequests = useRef(new RequestScope());
  const playlistRequests = useRef(new RequestScope());
  const [cookieError, setCookieError] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; searchRequests.current.cancel(); playlistRequests.current.cancel(); };
  }, []);
  useEffect(() => {
    searchRequests.current.cancel();
    setSearching(false); setResults([]); setShowResults(false);
    if (!props.open) { playlistRequests.current.cancel(); setShowPls(false); }
  }, [source, kw, props.open]);
  const saveCookie = async (platform: "netease" | "kugou", cookie: string) => {
    setCookieError("");
    try {
      await invoke("set_music_cookie", { platform, cookie });
      if (!mounted.current) return;
      if (platform === "netease") setCookieNetease(!!cookie);
      else setCookieKugou(!!cookie);
      setCookieInput(""); setShowCookie(false);
    } catch (error) { if (mounted.current) setCookieError("账号保存失败：" + String(error)); }
  };
  useEffect(() => {
    invoke<boolean>("has_music_cookie", { platform: "netease" }).then((value) => { if (mounted.current) setCookieNetease(value); }).catch((error) => { if (mounted.current) setCookieError("账号读取失败：" + String(error)); });
    invoke<boolean>("has_music_cookie", { platform: "kugou" }).then((value) => { if (mounted.current) setCookieKugou(value); }).catch((error) => { if (mounted.current) setCookieError("账号读取失败：" + String(error)); });
  }, []);

  const song = p.song;
  const lines = useMemo(() => parseLrc(p.lyrics), [p.lyrics]);
  const activeLine = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < lines.length; i++) if (lines[i].time <= p.cur + 0.2) idx = i;
    return idx;
  }, [lines, Math.floor(p.cur)]);

  /* 歌词自动滚动（只滚容器自身）；用户手动滚动后暂停跟滚 2.5s，前奏不回弹 */
  const holdRef = useRef(0);
  const holdScroll = () => { holdRef.current = Date.now() + 2500; };
  useEffect(() => {
    if (!lyricBox.current || activeLine < 0) return;
    if (Date.now() < holdRef.current) return;
    const el = lyricBox.current.querySelector(`[data-line="${activeLine}"]`) as HTMLElement | null;
    if (el) lyricBox.current.scrollTop = el.offsetTop - lyricBox.current.clientHeight / 2;
  }, [activeLine]);

  useEffect(() => {
    if (!kw.trim()) setShowResults(false);
  }, [kw]);

  const doSearch = async () => {
    if (!kw.trim()) return;
    const requestId = searchRequests.current.start();
    setSearching(true); setSearchErr("");
    try {
      const r = await searchRequests.current.invoke<Song[]>(requestId, "music_search", { source, keyword: kw.trim() });
      if (!searchRequests.current.isCurrent(requestId)) return;
      playlistRequests.current.cancel();
      setResults(r); setShowResults(true); setShowPls(false); setShowList(false);
      if (!r.length) setSearchErr("没有搜到结果");
    } catch (e) {
      if (searchRequests.current.isCurrent(requestId)) { setResults([]); setSearchErr(String(e)); setShowResults(true); }
    } finally {
      if (searchRequests.current.isCurrent(requestId)) setSearching(false);
    }
  };

  const playResults = (i: number) => { player.setQueue(results, i); setShowResults(false); };

  const loadPls = async () => {
    searchRequests.current.cancel(); setSearching(false);
    const requestId = playlistRequests.current.start();
    setShowPls(true); setShowResults(false); setShowList(false); setPlsErr(""); setPls(null);
    try {
      const r = await playlistRequests.current.invoke<Array<{ id: number; name: string; trackCount: number }>>(requestId, "music_my_playlists", {});
      if (!playlistRequests.current.isCurrent(requestId)) return;
      setPls(r.map((x) => ({ id: String(x.id), name: x.name, trackCount: x.trackCount })));
    } catch (e) { if (playlistRequests.current.isCurrent(requestId)) setPlsErr(String(e)); }
  };
  const openPl = async (pid: string) => {
    const requestId = playlistRequests.current.start();
    try {
      const songs = await playlistRequests.current.invoke<Song[]>(requestId, "music_playlist_songs", { pid });
      if (!playlistRequests.current.isCurrent(requestId)) return;
      if (!songs.length) { setPlsErr("该歌单是空的"); return; }
      player.setQueue(songs, 0); setShowPls(false);
    } catch (e) { if (playlistRequests.current.isCurrent(requestId)) setPlsErr(String(e)); }
  };
  const seekToLine = (t: number) => { if (t > 0) player.seek(t); };

  /* 真·软件全屏（APP9 需求2）：Fullscreen API，不只是换布局 */
  const toggleFull = async () => {
    const next = !lyricsMode;
    setLyricsMode(next);
    try {
      if (next && !document.fullscreenElement) await document.documentElement.requestFullscreen();
      if (!next && document.fullscreenElement) await document.exitFullscreen();
    } catch { /* 用户拒绝或环境不支持时仅切布局 */ }
  };
  const closePlayer = async () => {
    if (lyricsMode) {
      setLyricsMode(false);
      try { if (document.fullscreenElement) await document.exitFullscreen(); } catch { /* ignore */ }
    }
    searchRequests.current.cancel(); playlistRequests.current.cancel();
    props.onClose();
  };

  const onLocalFiles = (files: FileList | null) => {
    if (!files || !files.length) return;
    const songs: Song[] = Array.from(files).map((f) => ({
      source: "local", id: f.name, name: f.name.replace(/\.[^.]+$/, ""), artist: "本地音乐",
      album: "", pic: "", durationMs: 0, localUrl: URL.createObjectURL(f),
    }));
    player.setQueue([...player.queue, ...songs], player.queue.length);
  };

  return createPortal(
    <div className={"mp-mask" + (props.open ? "" : " hidden")}>
      {lyricsMode && song?.pic && (
        <div className="mp-bg" style={{ backgroundImage: `url(${song.pic})` }} />
      )}
      <div className="mp-top">
        {cookieError && <div role="alert" style={{ color: "var(--text-1)" }}>{cookieError}</div>}
        <div className="mp-brand"><Icon name="star" size={18} />音乐</div>
        <div className="mp-tabs">
          {SOURCES.map((s) => (
            <button key={s.key} className={"mp-tab" + (source === s.key ? " on" : "")} onClick={() => setSource(s.key)}>{s.label}</button>
          ))}
          <button className="mp-tab mp-lib" onClick={() => fileRef.current?.click()}>本地曲库</button>
          <input ref={fileRef} type="file" accept="audio/*" multiple hidden onChange={(e) => onLocalFiles(e.target.files)} />
          {cookieNetease && <button className="mp-tab" onClick={loadPls}>我的歌单</button>}
          <button className={"mp-tab" + (cookieNetease ? " cookie-on" : "")} title="账号登录（网易云解锁 VIP / 酷狗提升直链成功率）"
            onClick={() => setShowCookie((v) => !v)}>
            账号
          </button>
        </div>
        {showCookie && (
          <div className="mp-cookie">
            <div className="mp-cookie-row">
              <span className="mp-cookie-plat">网易云</span>
              <span className={"mp-plat-tag" + (cookieNetease ? " on" : "")}>{cookieNetease ? "已登录" : "未登录"}</span>
              <input value={cookieTarget === "netease" ? cookieInput : ""}
                placeholder="网页版 Cookie 里的 MUSIC_U 值" onFocus={() => setCookieTarget("netease")}
                onChange={(e) => setCookieInput(e.target.value)} />
              <button className="mp-go" onClick={() => void saveCookie("netease", cookieInput.trim())}>保存</button>
              {cookieNetease && <button className="mp-go mp-cookie-clear" onClick={() => void saveCookie("netease", "")}>清除</button>}
            </div>
            <div className="mp-cookie-row">
              <span className="mp-cookie-plat">酷狗</span>
              <span className={"mp-plat-tag" + (cookieKugou ? " on" : "")}>{cookieKugou ? "已登录" : "未登录"}</span>
              <input value={cookieTarget === "kugou" ? cookieInput : ""}
                placeholder="酷狗网页版 Cookie（可选，提升直链成功率）" onFocus={() => setCookieTarget("kugou")}
                onChange={(e) => setCookieInput(e.target.value)} />
              <button className="mp-go" onClick={() => void saveCookie("kugou", cookieInput.trim())}>保存</button>
              {cookieKugou && <button className="mp-go mp-cookie-clear" onClick={() => void saveCookie("kugou", "")}>清除</button>}
            </div>
          </div>
        )}
        <div className="mp-search">
          <input value={kw} placeholder={`搜索${SOURCES.find((s) => s.key === source)?.label ?? ""}歌曲…`}
            onChange={(e) => setKw(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") doSearch(); }} />
          <button className="mp-go" onClick={doSearch} disabled={searching}>{searching ? "…" : "搜"}</button>
        </div>
        <button className={"mp-tab" + (lyricsMode ? " cookie-on" : "")} title="软件全屏（点歌词行可跳进度，Esc 退出）"
          onClick={toggleFull}>全屏</button>
        <button className="mp-close" onClick={closePlayer}><Icon name="close" size={18} /></button>
      </div>

      {showResults && (
        <div className="mp-results">
          <div className="mp-results-head">
            <span>搜索结果{results.length ? `（${results.length}）` : ""}</span>
            <button onClick={() => setShowResults(false)} title="收起"><Icon name="close" size={14} /></button>
          </div>
          {searchErr && <div className="mp-lyric-empty">{searchErr}</div>}
          {results.map((s, i) => (
            <div className="mp-result" key={s.source + s.id + i} onDoubleClick={() => playResults(i)}>
              {s.pic ? <img src={s.pic} alt="" /> : <div className="mp-result-cover"><Icon name="star" size={16} /></div>}
              <span className="mp-result-name" onClick={() => playResults(i)}>{s.name}{s.fee === 1 && <i className="mp-fee">VIP</i>}</span>
              <span className="mp-result-artist">{s.artist}</span>
              <span className="mp-result-album">{s.album}</span>
              <button onClick={() => { player.setQueue(results, i); }}><Icon name="play" size={13} /></button>
            </div>
          ))}
        </div>
      )}

      {lyricsMode ? (
        <div className="mp-full">
          <div className="mp-full-left">
            <div className={"mp-disc mp-disc-big" + (p.playing ? "" : " paused")}>
              {song?.pic ? <img src={song.pic} alt="" /> : <div className="mp-disc-holes"><Icon name="star" size={44} /></div>}
              <div className="mp-disc-center" />
            </div>
            <div className="mp-song-name">{song ? song.name : ""}</div>
            <div className="mp-song-artist">{song ? song.artist : ""}</div>
          </div>
          <div className="mp-lyric mp-lyric-full" ref={lyricBox} onWheel={holdScroll} onPointerDown={holdScroll}>
            {lines.length === 0 ? (
              <div className="mp-lyric-empty">♪ 暂无歌词</div>
            ) : lines.map((l, i) => (
              <div key={i} data-line={i} onClick={() => seekToLine(l.time)}
                className={"mp-line mp-line-big" + (i === activeLine ? " on" : "")}>{l.text || "…"}</div>
            ))}
          </div>
        </div>
      ) : (
        <div className="mp-main">
          <div className="mp-left">
            <div className={"mp-disc" + (p.playing ? "" : " paused")}>
              {song?.pic ? <img src={song.pic} alt="" /> : <div className="mp-disc-holes"><Icon name="star" size={44} /></div>}
              <div className="mp-disc-center" />
            </div>
            <div className="mp-song-name">{song ? song.name : "还没有播放歌曲"}</div>
            <div className="mp-song-artist">{song ? `${song.artist}${song.album ? " · " + song.album : ""}` : "搜索或从本地曲库添加，双击列表播放"}</div>
          </div>
          <div className="mp-lyric" ref={lyricBox} onWheel={holdScroll} onPointerDown={holdScroll}>
            {lines.length === 0 ? (
              <div className="mp-lyric-empty">♪ 暂无歌词</div>
            ) : lines.map((l, i) => (
              <div key={i} data-line={i} onClick={() => seekToLine(l.time)}
                className={"mp-line" + (i === activeLine ? " on" : "")}>{l.text || "…"}</div>
            ))}
          </div>
        </div>
      )}

      {p.error && <div className="mp-error">⚠ {p.error}</div>}

      <div className="mp-bar">
        <span className="mp-time">{fmtTime(p.cur)}</span>
        <input className="mp-seek" type="range" min={0} max={p.dur || 0} step={0.5} value={p.cur}
          onChange={(e) => player.seek(parseFloat(e.target.value))} />
        <span className="mp-time">{fmtTime(p.dur)}</span>
        <div className="mp-ctrl">
          <button title="列表" onClick={() => { setShowList((v) => { const nv = !v; if (nv) { setShowPls(false); setShowResults(false); } return nv; }); }}><Icon name="plan" size={17} /></button>
          <button title="上一首" onClick={() => player.prev()}><Icon name="arrow-l" size={18} /></button>
          <button className="mp-play" title="播放/暂停" onClick={() => player.toggle()}>
            <Icon name={p.playing ? "pause" : "play"} size={22} />
          </button>
          <button title="下一首" onClick={() => player.next()}><Icon name="arrow-r" size={18} /></button>
          <button title={p.mode === "all" ? "列表循环" : "单曲循环"} onClick={() => player.toggleMode()}>
            <span className={"mp-mode" + (p.mode === "one" ? " one" : "")}>{p.mode === "one" ? "1" : "∞"}</span>
          </button>
          <Icon name="star" size={14} />
          <input className="mp-vol" type="range" min={0} max={1} step={0.02} value={p.volume} onChange={(e) => player.setVolume(parseFloat(e.target.value))} />
        </div>
      </div>

      {showPls && (
        <div className="mp-results mp-pls-sheet">
          <div className="mp-list-head">我的歌单<span className="mp-list-tools"><button onClick={loadPls} title="刷新歌单"><Icon name="refresh" size={13} /></button><button onClick={() => { playlistRequests.current.cancel(); setShowPls(false); }}><Icon name="close" size={14} /></button></span></div>
          <div className="mp-list-body">
            {plsErr && <div className="mp-lyric-empty">{plsErr}</div>}
            {pls && pls.map((x) => (
              <div className="mp-list-item" key={x.id} onClick={() => openPl(x.id)}>
                <span className="mp-list-name">{x.name}</span>
                <span className="mp-list-artist">{x.trackCount} 首</span>
              </div>
            ))}
            {pls && !pls.length && <div className="mp-lyric-empty">账号下没有歌单</div>}
          </div>
        </div>
      )}
      {showList && (
        <div className="mp-list">
          <div className="mp-list-head">播放队列（{p.queue.length}）<button onClick={() => setShowList(false)}><Icon name="close" size={14} /></button></div>
          <div className="mp-list-body">
            {p.queue.map((s, i) => (
              <div key={i} className={"mp-list-item" + (i === p.index ? " on" : "")} onDoubleClick={() => player.playAt(i)}>
                <span className="mp-list-name" onClick={() => player.playAt(i)}>{s.name}</span>
                <span className="mp-list-artist">{s.artist}</span>
                <button onClick={() => { const q = p.queue.filter((_, j) => j !== i); const cur = p.queue[p.index]; const ni = q.indexOf(cur); player.queue = q; player.playAt(ni < 0 ? 0 : ni); }}><Icon name="close" size={12} /></button>
              </div>
            ))}
            {!p.queue.length && <div className="mp-lyric-empty">队列是空的，去搜索或加本地音乐吧</div>}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
