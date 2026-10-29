import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { ThinkingEffort } from "../lib/agentModels";
import type { useAgentModels } from "../hooks/useAgentModels";
import { Icon } from "../lib/icons";

type PowerLevel = "default" | Exclude<ThinkingEffort, "none">;
const effortName = (value: PowerLevel) => ({ default:"默认（low）", low:"low", high:"high", max:"Max" })[value];
export function AgentModelPicker({ settings, disabled }: {
  settings: ReturnType<typeof useAgentModels>; disabled: boolean; hasKey: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [present, setPresent] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const [preview, setPreview] = useState<PowerLevel | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const dragValue = useRef<PowerLevel | null>(null);
  const [lightningOn, setLightningOn] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const modelButton = useRef<HTMLButtonElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const effects = useRef<HTMLDivElement>(null);
  const id = useId();
  const { options, models, choose } = settings;
  const model = models.find(value => value.id === options.model);
  const name = model?.name ?? options.model;
  const levels = (["default", "low", "high", "max"] as PowerLevel[]).filter(value => model?.effort.supported_levels.includes(value === "default" ? "low" : value));
  const selected: PowerLevel = options.preset === "default" || options.effort === "none" ? "default" : options.effort;
  const effort = preview ?? selected;
  const maxSupported = !!model?.effort.supported_levels.includes("max");
  const lightningActive = lightningOn && options.effort === "max" && effort === "max" && maxSupported;
  const chooseLevel = (value: PowerLevel) => choose(value === "default" ? {model:options.model, effort:"low", preset:"default"} : {model:options.model, effort:value});
  const index = Math.max(0, levels.indexOf(effort));
  const cancelDrag = () => { dragValue.current = null; setPreview(null); setPosition(null); };
  const trackPointer = (e: ReactPointerEvent<HTMLInputElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (e.clientX - rect.left - 16) / Math.max(1, rect.width - 32)));
    const next = levels[Math.round(fraction * (levels.length - 1))];
    dragValue.current = next; setPreview(next); setPosition(fraction);
  };
  const close = () => { cancelDrag(); setOpen(false); };
  const showCard = () => { setShowModels(false); requestAnimationFrame(() => modelButton.current?.focus()); };
  useEffect(() => {
    if (open) { setPresent(true); return; }
    const timer = window.setTimeout(() => setPresent(false), 160);
    return () => window.clearTimeout(timer);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); e.stopPropagation();
      if (showModels) showCard(); else { close(); trigger.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape, true); };
  }, [open, showModels]);
  useEffect(() => { if (disabled) close(); }, [disabled]);
  useEffect(() => { cancelDrag(); }, [options.model, models]);
  useEffect(() => { if (options.effort !== "max" || !maxSupported) setLightningOn(false); }, [options.effort, maxSupported]);
  useEffect(() => { setLightningOn(false); }, [options.model]);
  useEffect(() => {
    if (!open || showModels || effort !== "max") return;
    // Change playback rate without restarting the CSS timeline or jumping its phase.
    const syncSpeed = () => {
      for (const animation of effects.current?.getAnimations?.({ subtree: true }) ?? []) {
        if (["agent-meteor", "agent-aurora"].includes((animation as CSSAnimation).animationName)) {
          animation.updatePlaybackRate(lightningActive ? 1.8 : 1);
        }
      }
    };
    syncSpeed();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    reduced?.addEventListener("change", syncSpeed);
    const observer = new MutationObserver(syncSpeed);
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    return () => { reduced?.removeEventListener("change", syncSpeed); observer.disconnect(); };
  }, [open, showModels, effort, lightningActive]);
  return <div className="agent-model-picker" ref={root} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}>
    <button ref={trigger} className="agent-model-trigger" aria-label="模型与思考强度" aria-expanded={open} aria-controls={id} disabled={disabled}
      title={`${name} · ${effortName(selected)}`} onClick={() => { if (open) close(); else { setOpen(true); setShowModels(false); } }}>
      <span>{name}</span><small>{selected === "default" ? "默认" : effortName(selected)}</small><span className="agent-picker-chevron" aria-hidden="true">⌄</span>
    </button>
    {(open || present) && <div className="agent-model-popover" data-open={open} data-effort={effort} data-max={effort === "max"} data-lightning={lightningActive} id={id} role="dialog" aria-label="模型与思考设置" aria-hidden={!open} inert={!open}>
      {showModels ? <div className="agent-model-page">
        <div className="agent-picker-heading"><button className="icon-btn" aria-label="返回思考强度" onClick={showCard}>‹</button><span>选择模型</span><button className="icon-btn" aria-label="关闭模型设置" onClick={() => { close(); trigger.current?.focus(); }}><Icon name="close" size={16}/></button></div>
        <div className="agent-model-list" role="group" aria-label="Agent 模型">
          {!model && <p className="agent-model-note">{options.model}（暂不可用）</p>}
          {models.map(value => <button key={value.id} aria-pressed={value.id === options.model} title={`${value.name} · ${value.input_modalities.includes("image") ? "支持文字与图片输入" : "文字输入"}`} onClick={() => { choose({ ...options, model: value.id }); showCard(); }}>
            <span>{value.name}</span>{value.id === options.model && <Icon name="check" size={16}/>}
          </button>)}
        </div>
      </div> : <div className="agent-power-card">
        <div className="agent-power-heading">
          <button className="agent-power-bolt" aria-label="切换 Max 闪电" aria-pressed={lightningActive} disabled={disabled || !maxSupported || options.effort !== "max" || preview !== null} title={!maxSupported ? "当前模型不支持 Max" : options.effort !== "max" ? "先将滑轨调到 Max，再点亮闪电" : lightningActive ? "熄灭闪电，思考强度仍为 Max" : "点亮闪电，思考强度仍为 Max"} onClick={() => setLightningOn(value => !value)}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d="m13 2-10 12h8l-1 8L21 9h-8l1-7Z"/></svg></button>
          <strong key={effort} className="agent-power-label">{effortName(effort)}</strong>
          <button className="icon-btn agent-power-reset" aria-label="重置思考强度" title="恢复默认：low" disabled={disabled || !model?.effort.supported_levels.includes("low")} onClick={() => { cancelDrag(); chooseLevel("default"); }}><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 10a8 8 0 1 1 0 5M4 4v6h6"/></svg></button>
        </div>
        <button ref={modelButton} className="agent-picker-model" onClick={() => setShowModels(true)} aria-label="选择模型"><span>{name}</span><span aria-hidden="true">›</span></button>
        <div className="agent-power-slider" data-dragging={preview !== null} data-keyboard={keyboardFocus} style={{ "--power": position ?? index / Math.max(1, levels.length - 1) } as CSSProperties}>
          <div className="agent-power-track" aria-hidden="true"><div className="agent-power-fill" ref={effects}><div className="agent-power-aurora"/><div className="agent-power-stars">{Array.from({length:10}, (_,i) => <i key={i} style={{ top:`${16+(i*29)%69}%`, animationDuration:`${7.6+i%4*1.3}s`, animationDelay:`${-(i*.97+.6)}s`, "--star-size":`${i%3===0?1.8:1.2}px`, "--star-rest":`${6+i*9}%` } as CSSProperties}/>)}</div></div></div>
          <div className="agent-power-stops" aria-hidden="true">{levels.map(value => <i key={value}/>)}</div>
          <span className="agent-power-thumb" aria-hidden="true"/>
          <input ref={slider} type="range" min={0} max={Math.max(0,levels.length-1)} step={1} value={index} aria-label="思考强度" aria-valuetext={effortName(effort)} disabled={disabled || !model || levels.length<2}
            onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.focus(); setKeyboardFocus(false); e.currentTarget.setPointerCapture?.(e.pointerId); trackPointer(e); }}
            onFocus={e => setKeyboardFocus(e.currentTarget.matches(":focus-visible"))} onBlur={() => setKeyboardFocus(false)}
            onPointerMove={e => { if (dragValue.current !== null) trackPointer(e); }}
            onChange={e => { if (dragValue.current === null) chooseLevel(levels[Number(e.target.value)]); }}
            onPointerUp={() => { const next = dragValue.current; cancelDrag(); if (next !== null) chooseLevel(next); }}
            onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}
            onKeyDown={e => { if (["ArrowLeft","ArrowDown","ArrowRight","ArrowUp","Home","End"].includes(e.key)) {
              setKeyboardFocus(true); e.preventDefault(); const next = e.key === "Home" ? 0 : e.key === "End" ? levels.length-1 : Math.max(0,Math.min(levels.length-1,index+(["ArrowRight","ArrowUp"].includes(e.key)?1:-1)));
              chooseLevel(levels[next]);
            } }} />
        </div>

        {!model && <p className="agent-picker-error" role="status">当前模型暂不可用，请选择其他模型</p>}
      </div>}

    </div>}
  </div>;
}
