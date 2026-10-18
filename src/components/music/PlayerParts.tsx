import { NETEASE_UNAVAILABLE_MESSAGE } from "../../lib/music/errors";
import { TrackArtwork } from "./TrackArtwork";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { player, parseLrc, fmtTime } from "../../lib/player";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { Icon } from "../../lib/icons";
import type { SourceId } from "../../lib/music/types";
import { CoverImage } from "./CoverImage";
import { LyricTools } from "./LyricTools";
import { isDbReady } from "../../lib/db";
import { requestAddToPlaylist } from "../../lib/music/playlists";

export const MusicProgress = memo(function MusicProgress() {
  const cur = usePlayerValue(() => player.cur);
  const dur = usePlayerValue(() => player.dur);
  const p = { cur, dur };
  return <>
        <span className="mp-time">{fmtTime(p.cur)}</span>
        <input className="mp-seek" type="range" min={0} max={p.dur || 0} step={0.5} value={p.cur}
          onChange={(e) => player.seek(parseFloat(e.target.value))} />
        <span className="mp-time">{fmtTime(p.dur)}</span>
  </>;
});

export const MusicControls = memo(function MusicControls({ onToggleList }: { onToggleList: (trigger?: HTMLButtonElement) => void }) {
  const playing = usePlayerValue(() => player.playing);
  const mode = usePlayerValue(() => player.mode);
  const volume = usePlayerValue(() => player.volume);
  const loading = usePlayerValue(() => player.loading);
  const p = { playing, mode, volume };
  return (
        <div className="mp-ctrl">
          <button title="列表" onClick={event => onToggleList(event.currentTarget)}><Icon name="plan" size={17} /></button>
          <button title="上一首" onClick={() => player.prev()}><Icon name="arrow-l" size={18} /></button>
          <button className="mp-play" title="播放/暂停" aria-busy={loading} onClick={() => player.toggle()}>
            <Icon name={p.playing ? "pause" : "play"} size={22} />
          </button>
          <button title="下一首" onClick={() => player.next()}><Icon name="arrow-r" size={18} /></button>
          <button title={p.mode === "all" ? "列表循环" : "单曲循环"} onClick={() => player.toggleMode()}>
            <span className={"mp-mode" + (p.mode === "one" ? " one" : "")}>{p.mode === "one" ? "1" : "∞"}</span>
          </button>
          <Icon name="star" size={14} />
          <input className="mp-vol" type="range" min={0} max={1} step={0.02} value={p.volume} onChange={(e) => player.setVolume(parseFloat(e.target.value))} />
        </div>
  );
});

export const MusicLyrics = memo(function MusicLyrics({ full = false }: { full?: boolean }) {
  const lyrics = usePlayerValue(() => player.lyrics);
  const loading = usePlayerValue(() => player.lyricsLoading);
  const notice = usePlayerValue(() => player.lyricNotice);
  const local = usePlayerValue(() => player.song?.source === "local" && !player.song.localUrl);
  const song = usePlayerValue(() => player.song);
  const [tools, setTools] = useState(false);
  const identity = `${song?.source}:${song?.id}`;
  useEffect(() => { setTools(false); }, [identity]);
  const lyricBox = useRef<HTMLDivElement | null>(null);
  const seekToLine = (t: number) => { if (t >= 0) player.seek(t); };
  const lines = useMemo(() => parseLrc(lyrics), [lyrics]);
  const activeLine = usePlayerValue(() => {
    let idx = -1;
    for (let i = 0; i < lines.length; i++) if (lines[i].time <= player.cur + 0.2) idx = i;
    return idx;
  });

  /* 歌词自动滚动（只滚容器自身）；用户手动滚动后暂停跟滚 2.5s，前奏不回弹 */
  const holdRef = useRef(0);
  useEffect(() => { holdRef.current = 0; }, [identity]);
  const cancelScroll = useRef(() => {}), follow = useRef(() => {});
  const drag = useRef<{ id: number; y: number; top: number; moved: boolean; box: HTMLDivElement } | null>(null);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<number | null>(null);
  const previewLine = () => {
    const box = lyricBox.current;
    if (!box || !lines.length) return;
    const rect = box.getBoundingClientRect(), middle = rect.top + box.clientTop + box.clientHeight / 2;
    let closest = 0, distance = Infinity;
    box.querySelectorAll<HTMLElement>("[data-line]").forEach(row => {
      const r = row.getBoundingClientRect(), delta = Math.abs(r.top + r.height / 2 - middle);
      if (delta < distance) { distance = delta; closest = Number(row.dataset.line); }
    });
    setPreview(closest);
  };
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const current = drag.current;
      if (!current || event.pointerId !== current.id) return;
      const delta = event.clientY - current.y;
      if (!current.moved && Math.abs(delta) > 5) {
        current.moved = true;
        try { current.box.setPointerCapture?.(current.id); } catch { /* pointer already ended */ }
      }
      if (!current.moved) return;
      event.preventDefault();
      current.box.scrollTop = Math.max(0, Math.min(current.box.scrollHeight - current.box.clientHeight, current.top - delta));
      previewLine();
    };
    const end = (event?: PointerEvent) => {
      const current = drag.current;
      if (!current || (event && event.pointerId !== current.id)) return;
      suppressClick.current = current.moved;
      drag.current = null;
      try { current.box.releasePointerCapture?.(current.id); } catch { /* already released */ }
      setPreview(null); holdRef.current = 0; follow.current();
    };
    const blur = () => end();
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end); window.removeEventListener("blur", blur);
      const current = drag.current; drag.current = null; holdRef.current = 0; suppressClick.current = false;
      try { if (current) current.box.releasePointerCapture?.(current.id); } catch { /* detached */ }
      setPreview(null);
    };
  }, [identity, lines, full]);
  const holdScroll = () => { holdRef.current = Date.now() + 2500; cancelScroll.current(); follow.current(); };
  useEffect(() => {
    let frame = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { cancelAnimationFrame(frame); clearTimeout(timer); };
    const scroll = () => {
      cancel();
      if (drag.current) return;
      const remaining = holdRef.current - Date.now();
      if (remaining > 0) { timer = setTimeout(scroll, remaining); return; }
      const box = lyricBox.current;
      const el = box?.querySelector<HTMLElement>(`[data-line="${activeLine}"]`);
      if (!box || !el || activeLine < 0) return;
      // offsetTop can belong to the stage's offsetParent. Compare viewport
      // rectangles instead, then translate only the lyric container's scroll.
      const row = el.getBoundingClientRect(), viewport = box.getBoundingClientRect();
      const target = Math.max(0, Math.min(box.scrollHeight - box.clientHeight,
        box.scrollTop + row.top + row.height / 2 - viewport.top - box.clientTop - box.clientHeight / 2));
      if (!window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { box.scrollTop = target; return; }
      const from = box.scrollTop, started = performance.now();
      const tick = (time: number) => {
        const progress = Math.min(1, Math.max(0, (time - started) / 360));
        box.scrollTop = from + (target - from) * (1 - Math.pow(1 - progress, 3));
        if (progress < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    const resize = () => {
      const box = lyricBox.current;
      if (box && box.clientHeight > 0) box.style.setProperty("--lyric-viewport-height", `${box.clientHeight}px`);
      scroll();
    };
    follow.current = scroll; cancelScroll.current = cancel; resize();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    if (lyricBox.current) observer?.observe(lyricBox.current);
    const current = lyricBox.current?.querySelector<HTMLElement>(`[data-line="${activeLine}"]`);
    if (current) observer?.observe(current);
    window.addEventListener("resize", scroll);
    return () => { cancel(); observer?.disconnect(); window.removeEventListener("resize", scroll); follow.current = () => {}; cancelScroll.current = () => {}; };
  }, [activeLine, lines, full, identity]);

  return (
          <div className={"mp-lyric-panel" + (full ? " mp-lyric-panel-full" : "")}>
          {song && !song.localUrl && <div className="mp-lyric-actions"><button disabled={loading} aria-busy={loading}
            onClick={() => { void player.refreshLyrics(true); }}>{loading ? "匹配歌词中…" : "重新加载歌词"}</button>
            <button disabled={!isDbReady()} onClick={() => setTools(true)}>匹配 / 导入歌词</button></div>}
          {notice && <div className="mp-lyric-hint" role="status">{notice}</div>}
          {tools && song && <LyricTools key={identity} song={song} onClose={() => setTools(false)} />}
          {preview !== null && lines[preview] && <div className="mp-lyric-preview-time" role="status" aria-label="拖动歌词时间预览">{fmtTime(lines[preview].time)}</div>}
          <div className={"mp-lyric" + (full ? " mp-lyric-full" : "") + (preview !== null ? " dragging" : "")} ref={lyricBox} onWheel={holdScroll}
            onPointerDown={event => {
              suppressClick.current = false;
              if (event.button !== 0 || !lines.length || drag.current) return;
              cancelScroll.current(); holdRef.current = 0;
              drag.current = { id: event.pointerId, y: event.clientY, top: event.currentTarget.scrollTop, moved: false, box: event.currentTarget };
              previewLine();
            }}
            onKeyDown={event => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) holdScroll(); }}>
            {lines.length === 0 && lyrics.trim() ? <div className="mp-untimed-lyrics">{lyrics}</div> : lines.length === 0 ? (
              <div className="mp-lyric-empty">{local && loading ? "♪ 正在匹配歌词" : "♪ 暂无歌词"}{local && <div className="mp-lyric-hint">{loading ? "正在读取本地歌词并查找匹配…" : "暂无匹配歌词，可点击重新加载重试"}</div>}</div>
            ) : lines.map((l, i) => (
              <div key={i} data-line={i} onClick={event => { if (event.detail > 0 && suppressClick.current) { suppressClick.current = false; return; } seekToLine(l.time); }}
                className={"mp-line" + (full ? " mp-line-big" : "") + (i === activeLine ? " on" : Math.abs(i - activeLine) <= 2 ? " near" : " distant")}>{l.text}</div>
            ))}
          </div>
          </div>
  );
});

function VinylRecord({full,playing,url,identity}:{full:boolean;playing:boolean;url:string;identity:string}) {
  return <div className={"mp-record"+(full?" mp-record-full":"")}>
    <div className={"mp-disc"+(full?" mp-disc-big":"")+(playing?"":" paused")}>
      <CoverImage url={url} identity={identity}/><div className="mp-disc-center"/>
    </div>
    <svg className="mp-tonearm" viewBox="0 0 300 300" aria-hidden="true">
      <circle cx="278" cy="24" r="13" fill="#22364b" stroke="#a7bacb" strokeWidth="2"/>
      <g className={"mp-tonearm-arm "+(playing?"engaged":"parked")}>
        <path d="M278 24 L284 118 Q286 132 272 144 L262 160" fill="none" stroke="#34485b" strokeWidth="9" strokeLinecap="round"/>
        <path d="M278 24 L284 118 Q286 132 272 144 L262 160" fill="none" stroke="#c5d5e3" strokeWidth="5" strokeLinecap="round"/>
        <path d="M277 25 L282 118 Q284 130 270 142" fill="none" stroke="#f1f6fb" strokeWidth="1.5" strokeLinecap="round"/>
        <path d="M257 155 L269 160 L264 175 L254 171 Z" fill="#e1ebf3" stroke="#8196a8" strokeWidth="1.5"/>
        <path d="M258 172 L258 179" stroke="#a7bacb" strokeWidth="2"/>
      </g>
      <circle cx="278" cy="24" r="6" fill="#e1ebf3"/>
    </svg>
  </div>;
}

export const MusicSong = memo(function MusicSong({ full, localLayout = false }: { full: boolean; localLayout?: boolean }) {
  const song = usePlayerValue(() => player.displaySong);
  const coverUrl = usePlayerValue(() => player.coverUrl);
  const playing = usePlayerValue(() => player.playing);
  const p = { playing };
  const sourceLabel = song?.source === "local" ? "本地" : "在线 · 网易云";
  return <>
      {full ? (
        <div className="mp-full">
          <div className="mp-full-left">
            <VinylRecord full playing={p.playing} url={coverUrl} identity={`${song?.source}:${song?.id}`}/>
          </div>
          <div className="mp-full-copy">
            <div className="mp-song-name">{song ? song.name : "还没有播放歌曲"}</div>
            <div className="mp-song-artist">{song ? `${song.artist}${song.album ? " · " + song.album : ""}` : ""}</div>
            {song && <span className="mp-source-label" aria-label="当前播放音源">{sourceLabel}</span>}
            <MusicLyrics full />
          </div>
        </div>
      ) : localLayout ? (
        <div className="mp-main mp-local-stage">
          <div className="mp-left">
            <VinylRecord full={false} playing={p.playing} url={coverUrl} identity={`${song?.source}:${song?.id}`}/>
          </div>
          <div className="mp-local-copy">
            <div className="mp-song-name" title={song?.name}>{song ? song.name : "还没有播放歌曲"}</div>
            <div className="mp-song-artist" title={song ? `${song.artist}${song.album ? " · " + song.album : ""}` : undefined}>{song ? `${song.artist}${song.album ? " · " + song.album : ""}` : "从下方曲库选择歌曲播放"}</div>
            <MusicLyrics />
          </div>
        </div>
      ) : (
        <div className="mp-main">
          <div className="mp-left">
            <VinylRecord full={false} playing={p.playing} url={coverUrl} identity={`${song?.source}:${song?.id}`}/>
            <div className="mp-song-name">{song ? song.name : "还没有播放歌曲"}</div>
            <div className="mp-song-artist">{song ? `${song.artist}${song.album ? " · " + song.album : ""}` : "搜索或从本地曲库添加，双击列表播放"}</div>
            {song && <span className="mp-source-label" aria-label="当前播放音源">{sourceLabel}</span>}
          </div>
          <MusicLyrics />
        </div>
      )}

  </>;
});

export const MusicError = memo(function MusicError() {
  const error = usePlayerValue(() => player.error);
  const coverError = usePlayerValue(() => player.coverError);
  return <>{error && <div role={error === NETEASE_UNAVAILABLE_MESSAGE ? "status" : "alert"} className={error === NETEASE_UNAVAILABLE_MESSAGE ? "mp-lyric-hint" : "mp-error"}>{error === NETEASE_UNAVAILABLE_MESSAGE ? error : `⚠ ${error}`}</div>}{coverError && <div className="mp-lyric-hint">{coverError}</div>}</>;
});

export const MusicQueue = memo(function MusicQueue({ open, onClose, source, embedded = false }: { open: boolean; onClose: () => void; source?: SourceId; embedded?: boolean }) {
  const queue = usePlayerValue(() => source ? player.queueFor(source) : player.queue);
  const index = usePlayerValue(() => source ? player.playingIndexFor(source) : player.index);
  const selected = source ?? player.queueSource;
  const label = selected === "local" ? "本地" : "在线 · 网易云";
  const p = { queue, index };
  return <>
      {open && (
        <div className={"mp-list" + (embedded ? " mp-list-embedded" : "")}>
          <div className="mp-list-head"><span>{label} · 播放队列（{p.queue.length}）</span>
            <button onClick={() => player.clearQueue(selected)} aria-label={`清空${label}队列`}>清空</button>
            {!embedded && <button onClick={() => onClose()}><Icon name="close" size={14} /></button>}</div>
          <div className="mp-list-body">
            {p.queue.map((s, i) => (
              <div key={i} className={"mp-list-item" + (i === p.index ? " on" : "")} onContextMenu={event=>requestAddToPlaylist(event,s)} onDoubleClick={() => player.playAt(i, false, selected)}>
                <span className="mp-list-name" onClick={() => player.playAt(i, false, selected)}><TrackArtwork song={s} /><span>{s.name}</span></span>
                <span className="mp-list-artist">{s.artist}</span>
                <button aria-label={`从${label}队列移除${s.name}`} onClick={() => { player.removeFromQueue(i, selected); }}><Icon name="close" size={12} /></button>
              </div>
            ))}
            {!p.queue.length && <div className="mp-lyric-empty">队列是空的，去搜索或加本地音乐吧</div>}
          </div>
        </div>
      )}
  </>;
});
