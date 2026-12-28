import { useCallback, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAnchoredBubble } from "../../hooks/useAnchoredBubble";
import { usePlayerValue } from "../../hooks/usePlayerValue";
import { Icon } from "../../lib/icons";
import { parseLrc } from "../../lib/music/lrc";
import { player } from "../../lib/player";
import "../../styles/confirmAction.css";

const step = 100;
const maximum = 10_000;

export function useLyricAdjustment(identity: string, showToast?: (message: string) => void) {
  const key = `wb_lyric_timing:${identity}`;
  const [change, setChange] = useState<{ key: string; offset: number }>();
  const persisted = useMemo(() => {
    try {
      const value = Number(localStorage.getItem(key));
      return Number.isInteger(value) && Math.abs(value) <= maximum ? value : 0;
    } catch { return 0; }
  }, [key]);
  const offset = change?.key === key ? change.offset : persisted;
  const adjust = useCallback((next: number) => {
    const value = Math.min(maximum, Math.max(-maximum, next));
    setChange({ key, offset: value });
    try {
      if (value) localStorage.setItem(key, String(value));
      else localStorage.removeItem(key);
    } catch { showToast?.("歌词校准仅在本次播放会话中生效。"); }
  }, [key, showToast]);
  return [offset, adjust] as const;
}

export function LyricTimingControl({ offset, onChange }: { offset: number; onChange: (next: number) => void }) {
  const lyrics = usePlayerValue(() => player.lyrics);
  const hasTimedLyrics = useMemo(() => parseLrc(lyrics).length > 0, [lyrics]);
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const earlier = useRef<HTMLButtonElement>(null);
  useAnchoredBubble(open, trigger, panel, earlier, setOpen, !hasTimedLyrics);
  if (!hasTimedLyrics) return null;

  const status = offset ? `${offset < 0 ? "提前" : "延后"} ${(Math.abs(offset) / 1000).toFixed(1)} 秒` : "原时间";
  return <>
    <button type="button" ref={trigger} className="mp-tab mp-lyric-timing-trigger" data-player-space-native
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      <Icon name="clock" size={15} />歌词校准
    </button>
    {open && createPortal(<div ref={panel} id={id} className="confirm-action mp-lyric-timing-bubble" role="dialog" aria-labelledby={`${id}-title`}>
      <strong id={`${id}-title`}>歌词校准</strong>
      <output aria-label="当前歌曲的校准量">{status}</output>
      <div className="mp-lyric-timing-actions">
        <button type="button" className="btn btn-soft btn-sm" aria-disabled={offset <= -maximum}
          onClick={() => { if (offset > -maximum) onChange(offset - 500); }}>-0.5s</button>
        <button type="button" className="btn btn-soft btn-sm" ref={earlier} aria-disabled={offset <= -maximum}
          onClick={() => { if (offset > -maximum) onChange(offset - step); }}>提前 0.1 秒</button>
        <button type="button" className="btn btn-soft btn-sm" aria-disabled={offset >= maximum}
          onClick={() => { if (offset < maximum) onChange(offset + step); }}>延后 0.1 秒</button>
        <button type="button" className="btn btn-soft btn-sm" aria-disabled={offset >= maximum}
          onClick={() => { if (offset < maximum) onChange(offset + 500); }}>+0.5s</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(0)}>重置</button>
      </div>
    </div>, document.body)}
  </>;
}
