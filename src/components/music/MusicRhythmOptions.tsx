import { useLocale } from "../../lib/locale";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAnchoredBubble } from "../../hooks/useAnchoredBubble";
import { rhythmModes, type MusicRhythmMode } from "../../hooks/useRhythmMode";
import { Icon } from "../../lib/icons";
import "../../styles/confirmAction.css";

const rhythmEnglish: Record<MusicRhythmMode, [string, string]> = {
  album: ["Match album art", "Use colors from the current track's artwork."],
  fixed: ["Fixed blue and purple", "Keep the animation with a consistent color palette."],
  off: ["Off", "Disable music-reactive lighting in the player and dock."],
};

export function MusicRhythmOptions({ mode, onChange }: { mode: MusicRhythmMode; onChange: (mode: MusicRhythmMode) => void }) {
  const { t: ui } = useLocale();
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLInputElement>(null);
  const current = rhythmModes.find(option => option.value === mode) ?? rhythmModes[0];
  useAnchoredBubble(open, trigger, panel, selected, setOpen);
  return <div className="setting-row player-rhythm-setting">
    <div><div className="t">{ui("音乐律动光效", "Music-reactive lighting")}</div><div className="d">{ui("播放时，让播放岛和播放器背景随音乐起伏。", "Animate the player dock and background with the music.")}</div></div>
    <button ref={trigger} className="btn btn-soft btn-sm" type="button" aria-label={ui("选择音乐律动光效", "Choose music-reactive lighting")}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(value => !value)}>
      <Icon name="rhythm" size={16} />
      {ui(current.label, rhythmEnglish[current.value][0])}
      <Icon name="chevron-down" size={14} />
    </button>
    {open && createPortal(<div ref={panel} className="confirm-action rhythm-choices" id={id} role="dialog" aria-labelledby={`${id}-title`}>
      <strong id={`${id}-title`}>{ui("音乐律动光效", "Music-reactive lighting")}</strong>
      <fieldset aria-label={ui("光效模式", "Lighting mode")}>
        {rhythmModes.map(option => <label className="rhythm-choice" key={option.value}>
          <input ref={mode === option.value ? selected : undefined} type="radio" name={id}
            checked={mode === option.value} onChange={() => onChange(option.value)} />
          <span><strong>{ui(option.label, rhythmEnglish[option.value][0])}</strong><small>{ui(option.detail, rhythmEnglish[option.value][1])}</small></span>
        </label>)}
      </fieldset>
    </div>, document.body)}
  </div>;
}
