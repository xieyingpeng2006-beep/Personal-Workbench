import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAnchoredBubble } from "../../hooks/useAnchoredBubble";
import { rhythmModes, type MusicRhythmMode } from "../../hooks/useRhythmMode";
import { Icon } from "../../lib/icons";
import "../../styles/confirmAction.css";

export function MusicRhythmOptions({ mode, onChange }: { mode: MusicRhythmMode; onChange: (mode: MusicRhythmMode) => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLInputElement>(null);
  useAnchoredBubble(open, trigger, panel, selected, setOpen);
  return <div className="setting-row player-rhythm-setting">
    <div><div className="t">音乐律动光效</div><div className="d">播放时，让播放岛和播放器背景随音乐起伏。</div></div>
    <button ref={trigger} className="btn btn-soft btn-sm" type="button" aria-label="选择音乐律动光效"
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(value => !value)}>
      <Icon name="rhythm" size={16} />
      {rhythmModes.find(option => option.value === mode)?.label ?? rhythmModes[0].label}
      <Icon name="chevron-down" size={14} />
    </button>
    {open && createPortal(<div ref={panel} className="confirm-action rhythm-choices" id={id} role="dialog" aria-labelledby={`${id}-title`}>
      <strong id={`${id}-title`}>音乐律动光效</strong>
      <fieldset aria-label="光效模式">
        {rhythmModes.map(option => <label className="rhythm-choice" key={option.value}>
          <input ref={mode === option.value ? selected : undefined} type="radio" name={id}
            checked={mode === option.value} onChange={() => onChange(option.value)} />
          <span><strong>{option.label}</strong><small>{option.detail}</small></span>
        </label>)}
      </fieldset>
    </div>, document.body)}
  </div>;
}
