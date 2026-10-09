import { memo, useEffect, useMemo, useRef } from "react";
import { player, parseLrc, fmtTime } from "../../lib/player";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { Icon } from "../../lib/icons";
import type { SourceId } from "../../lib/music/types";
import { CoverImage } from "./CoverImage";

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
  const holdScroll = () => { holdRef.current = Date.now() + 2500; };
  useEffect(() => {
    if (!lyricBox.current || activeLine < 0) return;
    if (Date.now() < holdRef.current) return;
    const el = lyricBox.current.querySelector(`[data-line="${activeLine}"]`) as HTMLElement | null;
    if (el) lyricBox.current.scrollTop = el.offsetTop - lyricBox.current.clientHeight / 2;
  }, [activeLine]);

  return (
          <div className={"mp-lyric-panel" + (full ? " mp-lyric-panel-full" : "")}>
          {local && <div className="mp-lyric-actions"><button disabled={loading} aria-busy={loading}
            onClick={() => { void player.refreshLocalLyrics(true); }}>{loading ? "匹配歌词中…" : "重新加载歌词"}</button></div>}
          {local && notice && <div className="mp-lyric-hint" role="status">{notice}</div>}
          <div className={"mp-lyric" + (full ? " mp-lyric-full" : "")} ref={lyricBox} onWheel={holdScroll} onPointerDown={holdScroll}>
            {lines.length === 0 ? (
              <div className="mp-lyric-empty">{local && loading ? "♪ 正在匹配歌词" : "♪ 暂无歌词"}{local && <div className="mp-lyric-hint">{loading ? "正在查找在线歌词…" : "暂无匹配歌词，可点击重新加载重试"}</div>}</div>
            ) : lines.map((l, i) => (
              <div key={i} data-line={i} onClick={() => seekToLine(l.time)}
                className={"mp-line" + (full ? " mp-line-big" : "") + (i === activeLine ? " on" : "")}>{l.text || "…"}</div>
            ))}
          </div>
          </div>
  );
});

export const MusicSong = memo(function MusicSong({ full }: { full: boolean }) {
  const song = usePlayerValue(() => player.displaySong);
  const coverUrl = usePlayerValue(() => player.coverUrl);
  const playing = usePlayerValue(() => player.playing);
  const p = { playing };
  const sourceLabel = song?.source === "local" ? "本地" : song?.source === "kugou" ? "在线 · 酷狗" : "在线 · 网易云";
  return <>
      {full ? (
        <div className="mp-full">
          <div className="mp-full-left">
            <div className={"mp-disc mp-disc-big" + (p.playing ? "" : " paused")}>
              <CoverImage url={coverUrl} identity={`${song?.source}:${song?.id}`} />
              <div className="mp-disc-center" />
            </div>
          </div>
          <div className="mp-full-copy">
            <div className="mp-song-name">{song ? song.name : "还没有播放歌曲"}</div>
            <div className="mp-song-artist">{song ? `${song.artist}${song.album ? " · " + song.album : ""}` : ""}</div>
            {song && <span className="mp-source-label" aria-label="当前播放音源">{sourceLabel}</span>}
            <MusicLyrics full />
          </div>
        </div>
      ) : (
        <div className="mp-main">
          <div className="mp-left">
            <div className={"mp-disc" + (p.playing ? "" : " paused")}>
              <CoverImage url={coverUrl} identity={`${song?.source}:${song?.id}`} />
              <div className="mp-disc-center" />
            </div>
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
  return <>{error && <div className="mp-error">⚠ {error}</div>}{coverError && <div className="mp-lyric-hint">{coverError}</div>}</>;
});

export const MusicQueue = memo(function MusicQueue({ open, onClose, source, embedded = false }: { open: boolean; onClose: () => void; source?: SourceId; embedded?: boolean }) {
  const queue = usePlayerValue(() => source ? player.queueFor(source) : player.queue);
  const index = usePlayerValue(() => source ? player.playingIndexFor(source) : player.index);
  const selected = source ?? player.queueSource;
  const label = selected === "local" ? "本地" : selected === "netease" ? "在线 · 网易云" : "在线 · 酷狗";
  const p = { queue, index };
  return <>
      {open && (
        <div className={"mp-list" + (embedded ? " mp-list-embedded" : "")}>
          <div className="mp-list-head"><span>{label} · 播放队列（{p.queue.length}）</span>
            <button onClick={() => player.clearQueue(selected)} aria-label={`清空${label}队列`}>清空</button>
            {!embedded && <button onClick={() => onClose()}><Icon name="close" size={14} /></button>}</div>
          <div className="mp-list-body">
            {p.queue.map((s, i) => (
              <div key={i} className={"mp-list-item" + (i === p.index ? " on" : "")} onDoubleClick={() => player.playAt(i, false, selected)}>
                <span className="mp-list-name" onClick={() => player.playAt(i, false, selected)}>{s.name}</span>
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
