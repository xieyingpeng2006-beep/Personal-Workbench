import { libraryInvoke } from "../../lib/music/library";
import { NETEASE_UNAVAILABLE_MESSAGE } from "../../lib/music/errors";
import { SaveSongsDialog } from "./PlaylistContextMenu";
import { TrackArtwork } from "./TrackArtwork";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { player, parseLrc, fmtTime } from "../../lib/player";
import { lyricTextParts } from "../../lib/music/lrc";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { Icon } from "../../lib/icons";
import { musicSourceLabels, type Song, type SourceId } from "../../lib/music/types";
import { MusicSourceTag } from "./MusicPlatformIcon";
import { CoverImage } from "./CoverImage";
import { requestAddToPlaylist } from "../../lib/music/playlists";
import { useCurrentLyric } from "../../hooks/useCurrentLyric";
import { usePointerReorder } from "../../hooks/usePointerReorder";
import { favoriteKey, toggleMusicFavorite, useMusicFavorites } from "../../lib/music/favorites";

export const MusicProgress = memo(function MusicProgress() {
  const cur = usePlayerValue(() => player.cur);
  const dur = usePlayerValue(() => player.dur);
  const buffered = usePlayerValue(() => player.bufferedRatio);
  const playPct = dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
  const bufPct = Math.max(playPct, Math.min(100, buffered * 100));
  return <>
        <span className="mp-time">{fmtTime(cur)}</span>
        <input className="mp-seek" type="range" min={0} max={dur || 0} step={0.5} value={cur}
          style={{ "--play-pct": `${playPct.toFixed(2)}%`, "--buf-pct": `${bufPct.toFixed(2)}%` } as CSSProperties}
          onChange={(e) => player.seek(parseFloat(e.target.value))} />
        <span className="mp-time">{fmtTime(dur)}</span>
  </>;
});

export const MusicControls = memo(function MusicControls({
  onToggleList,
  compact = false,
}: {
  onToggleList: (trigger?: HTMLButtonElement) => void;
  compact?: boolean;
}) {
  const playing = usePlayerValue(() => player.playing);
  const mode = usePlayerValue(() => player.mode);
  const volume = usePlayerValue(() => player.volume);
  const loading = usePlayerValue(() => player.loading);
  const song = usePlayerValue(() => player.displaySong);
  const favorites = useMusicFavorites();
  const liked = !!song && favorites.some(item => item.key === favoriteKey(song));
  const lastVolumeRef = useRef(0.8);
  const modeLabel = mode === "one" ? "单曲循环" : mode === "shuffle" ? "随机播放" : "列表循环";
  const modeIcon = mode === "one" ? "repeat-1" : mode === "shuffle" ? "shuffle" : "repeat";
  const toggleMute = () => {
    if (volume > 0.001) {
      lastVolumeRef.current = volume;
      player.setVolume(0);
    } else {
      player.setVolume(lastVolumeRef.current || 0.8);
    }
  };
  return (
        <div className="mp-ctrl">
          {!compact && song && (
            <button
              type="button"
              className={"mp-fav-btn" + (liked ? " is-liked" : "")}
              data-source={song.source}
              aria-pressed={liked}
              title={liked ? "取消收藏" : "收藏到综合收藏"}
              aria-label={liked ? `取消收藏 ${song.name}` : `收藏 ${song.name}`}
              onClick={() => toggleMusicFavorite(song)}
            >
              <Icon name="heart" size={16} />
            </button>
          )}
          <button type="button" title="播放队列" aria-label="播放队列" onClick={event => onToggleList(event.currentTarget)}><Icon name="plan" size={17} /></button>
          <button type="button" title="上一首" aria-label="上一首" onClick={() => player.prev()}><Icon name="arrow-l" size={18} /></button>
          <button type="button" className="mp-play" title="播放/暂停" aria-label={playing ? "暂停" : "播放"} data-playing={playing} aria-busy={loading} onClick={() => player.toggle()}>
            <span className="mp-play-symbol" aria-hidden="true">
              <Icon name="play" size={22} />
              <Icon name="pause" size={22} />
            </span>
          </button>
          <button type="button" title="下一首" aria-label="下一首" onClick={() => player.next()}><Icon name="arrow-r" size={18} /></button>
          <button type="button" title={modeLabel} aria-label={`播放模式：${modeLabel}`} className={"mp-mode-btn" + (mode !== "all" ? " is-active" : "")} onClick={() => player.toggleMode()}>
            <Icon name={modeIcon} size={15} />
          </button>
          <button type="button" className="mp-vol-btn" title={volume <= 0.001 ? "取消静音" : "静音"} aria-label={volume <= 0.001 ? "取消静音" : "静音"} onClick={toggleMute}>
            <Icon name={volume <= 0.001 ? "volume-x" : "volume"} size={15} />
          </button>
          <input className="mp-vol" aria-label="音量" type="range" min={0} max={1} step={0.02} value={volume} onChange={(e) => player.setVolume(parseFloat(e.target.value))} />
        </div>
  );
});

const wideLyricGlyph = /[\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u;
const lyricCombiningGlyph = /[\p{Mark}\p{Join_Control}]/u;

// Estimate a lyric's width in em once, then let CSS adapt it to the panel width.
function lyricTextWidth(text: string): number {
  let width = 0;
  for (const glyph of text) {
    if (lyricCombiningGlyph.test(glyph)) continue;
    width += wideLyricGlyph.test(glyph) ? 1 : glyph === " " ? .3 : .58;
  }
  return Math.max(1, Math.round(width * 10) / 10);
}

export const MusicLyrics = memo(function MusicLyrics({ full = false, visible = true, offset = 0 }: {
  full?: boolean; visible?: boolean; offset?: number;
}) {
  const lyrics = usePlayerValue(() => player.lyrics);
  const loading = usePlayerValue(() => player.lyricsLoading);
  const notice = usePlayerValue(() => player.lyricNotice);
  const local = usePlayerValue(() => player.song?.source === "local" && !player.song.localUrl);
  const song = usePlayerValue(() => player.song);
  const identity = `${song?.source}:${song?.id}`;
  const panel = useRef<HTMLDivElement | null>(null);
  const lyricBox = useRef<HTMLDivElement | null>(null);
  const previewButton = useRef<HTMLButtonElement | null>(null);
  const lines = useMemo(() => parseLrc(lyrics, offset).map(line => {
    const { primary, translation } = lyricTextParts(line.text);
    const primaryWidth = lyricTextWidth(primary);
    const translationWidth = translation ? lyricTextWidth(translation) : 0;
    return { ...line, primary, translation, primaryWidth, translationWidth };
  }), [lyrics, offset]);
  const singingLine = useCurrentLyric(lines, visible);
  // Keep the first lyric in view during the intro; scaling starts at its cue.
  const activeLine = lines.length ? Math.max(0, singingLine) : -1;

  /* While browsing, hold the preview long enough to choose either seek action. */
  const holdRef = useRef(0);
  const cancelScroll = useRef(() => {}), follow = useRef(() => {});
  const drag = useRef<{ id: number; y: number; top: number; moved: boolean; box: HTMLDivElement } | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<{ index: number; top: number } | null>(null);
  const holdScroll = () => {
    if (!lines.length || !visible) return;
    holdRef.current = Date.now() + 5000;
    follow.current();
  };
  const previewLine = () => {
    const box = lyricBox.current, container = panel.current;
    if (!box || !container || !box.clientHeight || !lines.length) return;
    const rect = box.getBoundingClientRect(), middle = rect.top + box.clientTop + box.clientHeight / 2;
    // Row centres are ordered even when lyrics wrap. Read only the two nearest
    // candidates instead of forcing a layout read for every lyric on each move.
    const rows = box.children;
    const centre = (index: number) => {
      const r = rows[index].getBoundingClientRect();
      return r.top + r.height / 2;
    };
    let low = 0, high = rows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (centre(mid) < middle) low = mid + 1;
      else high = mid;
    }
    let closest = Math.min(low, rows.length - 1);
    if (low > 0 && (low === rows.length || middle - centre(low - 1) <= centre(low) - middle)) closest = low - 1;
    const halfRange = Math.max(0, box.clientHeight / 2 - 17);
    const rowCenter = centre(closest);
    const top = Math.min(middle + halfRange, Math.max(middle - halfRange, rowCenter)) - container.getBoundingClientRect().top;
    setPreview(previous => previous?.index === closest && previous.top === top ? previous : { index: closest, top });
  };
  const finishBrowse = () => {
    holdRef.current = 0;
    setPreview(null);
    follow.current();
  };
  useEffect(() => {
    if (!visible) return;
    const move = (event: PointerEvent) => {
      const current = drag.current;
      if (!current || event.pointerId !== current.id) return;
      const delta = event.clientY - current.y;
      if (!current.moved && Math.abs(delta) > 5) {
        current.moved = true;
        setDragging(true);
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
      setDragging(false);
      if (current.moved && event?.type === "pointerup") holdScroll();
      else if (event?.type !== "pointerup") finishBrowse();
      else follow.current();
    };
    const blur = () => { if (drag.current) end(); else finishBrowse(); };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end); window.removeEventListener("blur", blur);
      const current = drag.current; drag.current = null; holdRef.current = 0; suppressClick.current = false;
      try { if (current) current.box.releasePointerCapture?.(current.id); } catch { /* detached */ }
      setPreview(null); setDragging(false);
    };
  }, [identity, lines, full, visible]);
  useEffect(() => {
    if (!visible) return;
    let frame = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { cancelAnimationFrame(frame); clearTimeout(timer); };
    const scroll = () => {
      cancel();
      if (drag.current) return;
      const remaining = holdRef.current - Date.now();
      if (holdRef.current && previewButton.current?.matches(":focus, :hover")) return;
      if (remaining > 0) { timer = setTimeout(scroll, remaining); return; }
      if (holdRef.current) { holdRef.current = 0; setPreview(null); }
      const box = lyricBox.current;
      const el = box?.querySelector<HTMLElement>(`[data-line="${activeLine}"]`);
      if (!box || !el || activeLine < 0) return;
      // offsetTop can belong to the stage's offsetParent. Compare viewport
      // rectangles instead, then translate only the lyric container's scroll.
      const row = el.getBoundingClientRect(), viewport = box.getBoundingClientRect();
      const target = Math.max(0, Math.min(box.scrollHeight - box.clientHeight,
        box.scrollTop + row.top + row.height / 2 - viewport.top - box.clientTop - box.clientHeight / 2));
      if (document.body.classList.contains("reduce-motion") || !window.matchMedia
        || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { box.scrollTop = target; return; }
      const from = box.scrollTop, started = performance.now();
      const tick = (time: number) => {
        const progress = Math.min(1, Math.max(0, (time - started) / 280));
        box.scrollTop = from + (target - from) * (1 - Math.pow(1 - progress, 3));
        if (progress < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    const resize = () => {
      const box = lyricBox.current;
      if (box && box.clientHeight > 0) box.style.setProperty("--lyric-viewport-height", `${box.clientHeight}px`);
      if (holdRef.current || drag.current?.moved) previewLine();
      scroll();
    };
    follow.current = scroll; cancelScroll.current = cancel; resize();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    if (lyricBox.current) observer?.observe(lyricBox.current);
    const current = lyricBox.current?.querySelector<HTMLElement>(`[data-line="${activeLine}"]`);
    if (current) observer?.observe(current);
    window.addEventListener("resize", scroll);
    return () => { cancel(); observer?.disconnect(); window.removeEventListener("resize", scroll); follow.current = () => {}; cancelScroll.current = () => {}; };
  }, [activeLine, lines, full, identity, visible]);

  const target = preview && lines[preview.index];
  const previewTime = target ? fmtTime(target.time).padStart(5, "0") : "";
  return (
          <div ref={panel} className={"mp-lyric-panel" + (full ? " mp-lyric-panel-full" : "")}>
          {notice && <div className="mp-lyric-hint" role="status">{notice}</div>}
          <div className={"mp-lyric" + (full ? " mp-lyric-full" : "") + (dragging ? " dragging" : "")}
            data-timed={lines.length > 0} data-browsing={!!target} ref={lyricBox}
            role="region" aria-label="歌词" tabIndex={0}
            onWheel={holdScroll} onScroll={() => { if (holdRef.current || drag.current?.moved) previewLine(); }}
            onPointerDown={event => {
              suppressClick.current = false;
              if (event.button !== 0 || !lines.length || drag.current) return;
              cancelScroll.current();
              drag.current = { id: event.pointerId, y: event.clientY, top: event.currentTarget.scrollTop, moved: false, box: event.currentTarget };
            }}
            onKeyDown={event => {
              if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) holdScroll();
            }}>
            {lines.length === 0 && lyrics.trim() ? <div className="mp-untimed-lyrics">{lyrics}</div> : lines.length === 0 ? (
              <div className="mp-lyric-empty">{local && loading ? "♪ 正在匹配歌词" : "♪ 暂无歌词"}{local && <div className="mp-lyric-hint">{loading ? "正在读取本地歌词并查找匹配…" : "可在歌曲详情中重新加载或导入歌词"}</div>}</div>
            ) : lines.map((l, i) => (
              <button key={i} type="button" data-line={i} data-player-space-native
                data-preview={preview?.index === i} tabIndex={i === (preview?.index ?? activeLine) ? 0 : -1}
                aria-label={l.translation ? l.text : undefined}
                aria-current={i === singingLine ? "true" : undefined}
                onClick={event => {
                  if (event.detail > 0 && suppressClick.current) { suppressClick.current = false; return; }
                  player.seek(l.time);
                  finishBrowse();
                }}
                className={"mp-line" + (full ? " mp-line-big" : "") + (i === activeLine ? " on" : Math.abs(i - activeLine) <= 2 ? " near" : " distant")}>
                <span className="mp-line-copy" style={{ "--lyric-text-width": Math.max(l.primaryWidth, l.translationWidth) } as CSSProperties}>
                  <span className="mp-line-text" style={{ "--lyric-text-width": l.primaryWidth } as CSSProperties}>{l.primary}</span>
                  {l.translation && <span className="mp-line-text mp-line-translation" style={{ "--lyric-text-width": l.translationWidth } as CSSProperties}>{l.translation}</span>}
                </span>
              </button>
            ))}
          </div>
          {target && <div className="mp-lyric-guide" style={{ top: preview.top }}>
            <span className="mp-lyric-guide-time" aria-label="歌词时间预览">{previewTime}</span>
            <button ref={previewButton} type="button" className="mp-lyric-guide-play" data-player-space-native
              aria-label={`从 ${previewTime} 播放：${target.text}`} title={`从 ${previewTime} 播放`}
              onPointerLeave={holdScroll} onBlur={holdScroll}
              onClick={() => {
                if (document.activeElement === previewButton.current) lyricBox.current?.focus({ preventScroll: true });
                player.playFrom(target.time);
                finishBrowse();
              }}>
              <Icon name="play" size={15} />
            </button>
          </div>}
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

export const MusicSong = memo(function MusicSong({ full, localLayout = false, visible = true, lyricOffset = 0 }: {
  full: boolean; localLayout?: boolean; visible?: boolean; lyricOffset?: number;
}) {
  const song = usePlayerValue(() => player.displaySong);
  const coverUrl = usePlayerValue(() => player.coverUrl);
  const playing = usePlayerValue(() => player.playing);
  const [fullView, changeView] = useState<"both" | "disc" | "lyrics">("both");
  const [addingToPl, setAddingToPl] = useState(false);
  const p = { playing };
  return <>
      {full ? (
        <div className="mp-full" data-view={fullView}>
          <div className="mp-view-switch" role="group" aria-label="全屏显示">
            {(["both", "disc", "lyrics"] as const).map((view, i) => <button type="button" key={view}
              aria-pressed={view === fullView} onClick={() => changeView(view)}>{["双栏", "唱片", "歌词"][i]}</button>)}
          </div>
          <div className="mp-full-left">
            <VinylRecord full playing={p.playing} url={coverUrl} identity={`${song?.source}:${song?.id}`}/>
          </div>
          <div className="mp-full-copy">
            <div className="mp-song-name">{song ? song.name : "还没有播放歌曲"}</div>
            <div className="mp-song-artist">{song ? `${song.artist}${song.album ? " · " + song.album : ""}` : ""}</div>
            {song && (
              <div className="mp-stage-meta-row">
                <MusicSourceTag source={song.source} />
                <button type="button" className="mp-stage-quick-add" title="快捷添加到歌单" aria-label={`添加 ${song.name} 到歌单`} onClick={() => setAddingToPl(true)}>
                  <Icon name="plus" size={12} /><span>加歌单</span>
                </button>
              </div>
            )}
            <MusicLyrics full visible={visible && fullView !== "disc"} offset={lyricOffset} />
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
            <MusicLyrics visible={visible} offset={lyricOffset} />
          </div>
        </div>
      ) : (
        <div className="mp-main">
          <div className="mp-left">
            <VinylRecord full={false} playing={p.playing} url={coverUrl} identity={`${song?.source}:${song?.id}`}/>
            <div className="mp-song-name">{song ? song.name : "还没有播放歌曲"}</div>
            <div className="mp-song-artist">{song ? `${song.artist}${song.album ? " · " + song.album : ""}` : "搜索或从本地曲库添加，双击列表播放"}</div>
            {song && (
              <div className="mp-stage-meta-row">
                <MusicSourceTag source={song.source} />
                <button type="button" className="mp-stage-quick-add" title="快捷添加到歌单" aria-label={`添加 ${song.name} 到歌单`} onClick={() => setAddingToPl(true)}>
                  <Icon name="plus" size={12} /><span>加歌单</span>
                </button>
              </div>
            )}
          </div>
          <MusicLyrics visible={visible} offset={lyricOffset} />
        </div>
      )}
      {addingToPl && song && <SaveSongsDialog songs={[song]} onClose={() => setAddingToPl(false)} />}
  </>;
});

export const MusicError = memo(function MusicError({ onOpenAccounts }: { onOpenAccounts?: (platform: "netease" | "kugou" | "qqmusic") => void } = {}) {
  const error = usePlayerValue(() => player.error);
  const skipped = usePlayerValue(() => player.skipNotice);
  const coverError = usePlayerValue(() => player.coverError);
  const song = usePlayerValue(() => player.displaySong);
  const isOnline = song && (song.source === "netease" || song.source === "kugou" || song.source === "qqmusic");
  return <>
    {error && (
      <div role={error === NETEASE_UNAVAILABLE_MESSAGE ? "status" : "alert"} className={error === NETEASE_UNAVAILABLE_MESSAGE ? "mp-lyric-hint" : "mp-error mp-error-bar"}>
        <span>{error === NETEASE_UNAVAILABLE_MESSAGE ? error : `⚠ ${error}`}</span>
        {song && (
          <span className="mp-error-actions">
            <button type="button" onClick={() => void player.playSong(song, true)}>重试播放</button>
            <button type="button" onClick={() => player.next()}>下一首</button>
            {isOnline && onOpenAccounts && (
              <button type="button" onClick={() => onOpenAccounts(song.source as "netease" | "kugou" | "qqmusic")}>管理账号</button>
            )}
          </span>
        )}
      </div>
    )}
    {skipped && <div className="mp-lyric-hint" role="status">{skipped}</div>}
    {coverError && <div className="mp-lyric-hint">{coverError}</div>}
  </>;
});

function AudioCacheOptions() {
  const [status, setStatus] = useState<{ enabled: boolean; bytes: number } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const change = async (action: "status" | "enable" | "disable" | "clear") => {
    setPending(true); setError("");
    try {
      const result = await libraryInvoke<{ enabled: boolean; bytes: number }>("music_cache", { action });
      if (typeof result?.enabled === "boolean") setStatus(result);
    } catch (cause) { setError(String(cause)); }
    finally { setPending(false); }
  };
  useEffect(() => {
    if ("__TAURI_INTERNALS__" in window) void change("status");
  }, []);
  if (!status && !error) return null;
  return <div className="mp-resume-options">
    {status && <><label title="仅缓存平台明确允许的音频，最多 128 MiB。关闭会清空缓存，每次播放仍需联网验证。">
      <input type="checkbox" disabled={pending} checked={status.enabled}
        onChange={e => void change(e.target.checked ? "enable" : "disable")} /> 允许缓存公开音频</label>
      {status.enabled && <button disabled={pending} onClick={() => void change("clear")}>清空 {(status.bytes / 1048576).toFixed(1)} MiB</button>}
    </>}
    {error && <span role="alert">{error}<button disabled={pending} onClick={() => void change("status")}>刷新</button></span>}
  </div>;
}

export const MusicQueue = memo(function MusicQueue({ open, onClose, source, embedded = false }: { open: boolean; onClose: () => void; source?: SourceId; embedded?: boolean }) {
  const [selectedView, setSelectedView] = useState<"source" | "combined" | "temporary">();
  const [saving, setSaving] = useState<Song[] | null>(null);
  const [notice, setNotice] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const favorites = useMusicFavorites();
  const favSet = useMemo(() => new Set(favorites.map(f => f.key)), [favorites]);
  // 默认跟随正在播放的 active 队列：综合队列播放时看综合，否则看当前音源。
  // 旧综合队列即使仍在内存中，也不能抢占默认视图；用户仍可手动切到“综合队列”查看。
  const active = usePlayerValue(() => player.activeSource);
  const previousMix = usePlayerValue(() => player.previousMixSize);
  const hasTemporary = usePlayerValue(() => !!player.queueFor("temporary")?.length);
  const remember = usePlayerValue(() => player.remember);
  useEffect(() => { setSelectedView(undefined); }, [active, open]);
  const view = selectedView === "temporary" && !hasTemporary ? undefined : selectedView;
  // 清空临时混播后 active 仍是 temporary 但队列已空：回落到综合队列，避免两个页签都未选中。
  const currentView = view ?? (active === "temporary" && hasTemporary ? "temporary" : active === "mixed" || active === "temporary" ? "combined" : "source");
  const useCombined = currentView !== "source";
  const queueSource = currentView === "temporary" ? "temporary" : useCombined ? "mixed" : source;
  const queue = usePlayerValue(() => queueSource ? player.queueFor(queueSource) : player.queue);
  const index = usePlayerValue(() => queueSource ? player.playingIndexFor(queueSource) : player.index);
  const selected = source ?? player.queueSource;
  const label = currentView === "temporary" ? "临时混播" : useCombined ? "综合" : selected === "local" ? musicSourceLabels.local : "在线 · " + musicSourceLabels[selected];
  const mode = usePlayerValue(() => player.mode);
  const modeLabel = mode === "one" ? "单曲循环" : mode === "shuffle" ? "随机播放" : "列表循环";
  const modeIcon = mode === "one" ? "repeat-1" : mode === "shuffle" ? "shuffle" : "repeat";
  const p = { queue, index };
  const [scrollTop, setScrollTop] = useState(0);
  const rowHeight = 54;
  const windowed = queue.length > 200;
  const start = windowed ? Math.max(0, Math.min(queue.length - 80, Math.floor(scrollTop / rowHeight) - 16)) : 0;
  const end = windowed ? Math.min(start + 80, queue.length) : queue.length;
  const locate = () => {
    const list = listRef.current;
    if (!list || index < 0) return;
    if (!windowed) {
      list.querySelector<HTMLElement>(".mp-queue-item.on")?.scrollIntoView?.({ block: "center" });
      return;
    }
    list.scrollTop = Math.max(0, index * rowHeight - (list.clientHeight - rowHeight) / 2);
    setScrollTop(list.scrollTop);
  };
  const located = useRef(false);
  useLayoutEffect(() => {
    located.current = false;
    if (listRef.current) listRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [open, queueSource]);
  useLayoutEffect(() => {
    if (open && !located.current && index >= 0) { locate(); located.current = true; }
  });
  const reorder = usePointerReorder({
    listRef,
    enabled: open && p.queue.length > 1,
    onReorder: (from, to) => { if (from !== to) player.moveQueueItem(from, to, queueSource); },
  });
  const restorePreviousMix = () => {
    const wasActiveTemporary = player.activeSource === "temporary";
    player.restorePreviousMix();
    setSelectedView("temporary");
    setNotice(wasActiveTemporary ? "" : "已恢复到临时混播页签；当前播放不受影响，双击歌曲即可播放。");
  };
  return <>
      {open && (
        <div className={"mp-list" + (embedded ? " mp-list-embedded" : "")}>
          <div className="mp-playlist-tabs mp-queue-tabs" role="tablist" aria-label="播放队列视图">
            <button type="button" role="tab" aria-selected={currentView === "combined"} onClick={() => setSelectedView("combined")}>综合队列</button>
            <button type="button" role="tab" aria-selected={!useCombined} onClick={() => setSelectedView("source")}>当前音源</button>
            {hasTemporary && <button type="button" role="tab" aria-selected={currentView === "temporary"} onClick={() => setSelectedView("temporary")}>临时混播</button>}
          </div>
          <div className="mp-resume-options">
            <label><input type="checkbox" checked={remember} onChange={e => player.setRemember(e.target.checked)} /> 重启后恢复队列和进度</label>
            <button type="button" disabled={index < 0} onClick={locate}>定位当前曲</button>
          </div>
          <AudioCacheOptions />
          <div className="mp-list-head"><span>{label} · 播放队列（{p.queue.length}）</span>
            <div className="music-queue-actions">
              <button type="button" className="mp-queue-mode-pill" title={`切换播放模式（当前：${modeLabel}）`} onClick={() => player.toggleMode()}>
                <Icon name={modeIcon} size={13} /><span>{modeLabel}</span>
              </button>
              <button disabled={!p.queue.length} onClick={() => { setNotice(""); setSaving([...p.queue]); }}>保存为综合歌单</button>
              <button onClick={() => player.clearQueue(queueSource)} aria-label={"清空" + label + "队列"}>清空</button>
            </div>
            {!embedded && <button onClick={() => onClose()}><Icon name="close" size={14} /></button>}</div>
          {previousMix > 0 && <button type="button" title="取回最近一次被新队列覆盖的临时混播（含手动追加的歌曲）；仅保留最近一份。正在播放临时混播时恢复会切换并暂停。" onClick={restorePreviousMix}>{active === "temporary"
            ? `恢复上次临时混播（${previousMix} 首，切换时暂停）`
            : `恢复上次临时混播（${previousMix} 首，不打断当前播放）`}</button>}
          {notice && <p className="mp-lyric-empty" role="status">{notice}</p>}
          <div className="mp-list-body" ref={listRef} onScroll={e => { if (windowed) setScrollTop(e.currentTarget.scrollTop); }}
            onClickCapture={reorder.onClickCapture} onDoubleClickCapture={reorder.onDoubleClickCapture}
            onDragStart={event => event.preventDefault()}>
            {start > 0 && <div style={{ height: start * rowHeight }} />}
            {p.queue.slice(start, end).map((song, offset) => {
              const i = start + offset;
              const play = () => player.playAt(i, false, queueSource);
              const oneShot = player.isOneShot(song);
              const liked = favSet.has(favoriteKey(song));
              const nextTarget = p.index >= 0 ? Math.min(p.queue.length - 1, i > p.index ? p.index + 1 : p.index) : 0;
              const dragging = reorder.dragIndex === i;
              const dropTarget = reorder.dragIndex !== null && reorder.overIndex === i && !dragging;
              return <div
                key={`${song.source}:${song.id}:${i}`}
                data-reorder-index={i}
                style={windowed ? { height: rowHeight, minHeight: rowHeight, boxSizing: "border-box", marginBlock: 0 } : undefined}
                onPointerDown={event => reorder.onRowPointerDown(i, event)}
                data-source={song.source}
                className={"mp-list-item mp-queue-item" + (useCombined ? " mp-collection-row mp-collection-track" : "") + (i === p.index ? " on" : "") + (dragging ? " is-dragging" : "") + (dropTarget ? " drag-over" : "")}
                onContextMenu={event => requestAddToPlaylist(event, song)} onDoubleClick={play}>
                <span className="mp-queue-grip" title="拖动调整顺序" aria-hidden="true"
                  onPointerDown={event => { event.stopPropagation(); reorder.onHandlePointerDown(i, event); }}><Icon name="grip" size={13} /></span>
                {useCombined ? <button type="button" className="mp-collection-play" onClick={play}>
                  <span className="mp-queue-cover-wrap">
                    <TrackArtwork song={song} />
                    {i === p.index && <span className="mp-queue-cover-active" aria-hidden="true"><Icon name="rhythm" size={14} /></span>}
                  </span>
                  <span><strong title={song.name}>{song.name}{oneShot && <em className="mp-oneshot-badge">插播</em>}</strong><small title={song.artist}>{song.artist}</small></span>
                </button> : <span className="mp-list-name" onClick={play}>
                  <span className="mp-queue-cover-wrap">
                    <TrackArtwork song={song} />
                    {i === p.index && <span className="mp-queue-cover-active" aria-hidden="true"><Icon name="rhythm" size={14} /></span>}
                  </span>
                  <span>{song.name}{oneShot && <em className="mp-oneshot-badge">插播</em>}</span>
                </span>}
                {useCombined ? <MusicSourceTag source={song.source} /> : <span className="mp-list-artist">{song.artist}</span>}
                <button
                  type="button"
                  className={"mp-fav-btn mp-fav-sm" + (liked ? " is-liked" : "")}
                  data-source={song.source}
                  aria-pressed={liked}
                  title={liked ? "取消收藏" : "收藏"}
                  aria-label={(liked ? "取消收藏 " : "收藏 ") + song.name}
                  onClick={(e) => { e.stopPropagation(); toggleMusicFavorite(song); }}
                >
                  <Icon name="heart" size={13} />
                </button>
                {i !== p.index && (i !== nextTarget || mode !== "all") && (
                  <button
                    type="button"
                    title="移到下一首"
                    aria-label={"移到下一首 " + song.name}
                    onClick={(e) => { e.stopPropagation(); player.moveQueueItem(i, nextTarget, queueSource, true); setNotice("下一首播放 · " + song.name); }}
                  >
                    <Icon name="arrow-up-to-line" size={12} />
                  </button>
                )}
                <button aria-label={"从" + label + "队列移除" + song.name} onClick={() => player.removeFromQueue(i, queueSource)}><Icon name="close" size={12} /></button>
              </div>;
            })}
            {end < queue.length && <div style={{ height: (queue.length - end) * rowHeight }} />}
            {!p.queue.length && <div className="mp-lyric-empty">队列是空的，去搜索或加本地音乐吧</div>}
          </div>
        </div>
      )}
    {saving && <SaveSongsDialog songs={saving} onlyCombined onClose={() => setSaving(null)} onSaved={result => {
      setNotice("已保存 " + result.added + " 首" + (result.duplicates ? "，跳过重复 " + result.duplicates + " 首" : "") + (result.skipped ? "，跳过失效 " + result.skipped + " 首" : ""));
    }} />}
  </>;
});
