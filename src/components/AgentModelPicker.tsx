import { useLocale } from "../lib/locale";
import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { ThinkingEffort } from "../lib/agentModels";
import type { LocalModel } from "../lib/localAgent";
import { LocalChangeConfirmation } from "./LocalAgentControls";
import type { useAgentModels } from "../hooks/useAgentModels";
import { Icon } from "../lib/icons";
import { AGENT_PROVIDERS, activeAgentProvider, isAgentProvider, isCliAgentProvider, providerName, subscriptionProvider, useAgentAccess, type AgentProvider } from "../lib/agentProviders";
import { validModelId, loadProviderOptions, knownModel, modelOptions, defaultModelOptions, defaultThinkingEffort, supportedThinkingLevels, usesChatCompletionTools } from "../lib/agentModels";

type PowerLevel = "default" | Exclude<ThinkingEffort, "none">;
const effortName = (value: Exclude<PowerLevel, "default">) => value === "ultra" ? "Ultra" : value === "max" ? "Max" : value;
const pickerProviderName = (provider: Parameters<typeof subscriptionProvider>[0]) => providerName(subscriptionProvider(provider));
type PickerSettings = Pick<ReturnType<typeof useAgentModels>, "options" | "models" | "choose" | "refresh" | "refreshing" | "error">
  & Partial<Pick<ReturnType<typeof useAgentModels>, "addCustom" | "removeCustom" | "allModels" | "previewCatalog">>;

export function AgentModelPicker({ settings: primary, disabled, local }: {
  settings: PickerSettings; disabled: boolean; hasKey: boolean;
  local?: { selected: boolean; model?: LocalModel; models: LocalModel[]; selecting: boolean;
    onDemand: PickerSettings; openSettings?: () => void; select: (id: string) => void; selectRules: () => void; selectApi: () => void };
}) {
  const { t: ui } = useLocale();
  const [open, setOpen] = useState(false);
  const [present, setPresent] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const [browseLocal, setBrowseLocal] = useState(false);
  const [localChoiceId, setLocalChoiceId] = useState<string>();
  const [editingDemand, setEditingDemand] = useState(false);
  const [browseProvider, setBrowseProvider] = useState<AgentProvider>();
  const [customModel, setCustomModel] = useState("");
  const [customName, setCustomName] = useState("");
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<PowerLevel | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const dragValue = useRef<PowerLevel | null>(null);
  const [lightningOn, setLightningOn] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const modelButton = useRef<HTMLButtonElement>(null);
  const demandButton = useRef<HTMLButtonElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const effects = useRef<HTMLDivElement>(null);
  const id = useId();
  const settings = editingDemand && local ? local.onDemand : primary;
  const { options, models, choose } = settings;
  const access = useAgentAccess();
  const provider = options.provider ?? "deepseek";
  const listProvider = browseProvider ?? provider;
  const external = provider !== "deepseek";
  const model = models.find(value => value.id === options.model);
  const name = model?.name ?? (provider === "custom" ? "选择模型" : options.model || "选择模型");
  const triggerName = local?.selected
    ? local.model ? `${ui("本地", "Local")} · ${local.model.name}` : ui("本地规则", "Local rules")
    : name;
  const query = search.trim().toLowerCase();
  const localRows = !editingDemand && local ? local.models.filter(item => query
    ? `${item.name} ${item.id} 本地 local`.toLowerCase().includes(query) : browseLocal) : [];
  const localChoice = local?.models.find(item => item.id === localChoiceId);
  const providerRows = listProvider === provider ? models.map(model => ({ ...model, provider })) : settings.allModels?.filter(model => model.provider === listProvider) ?? [];
  const searchModels = (query && settings.allModels ? settings.allModels : browseLocal ? [] : providerRows)
    .filter(m => (!editingDemand || !isCliAgentProvider(m.provider)) && `${m.name} ${m.id} ${pickerProviderName(m.provider)}`.toLowerCase().includes(query));
  const levels: PowerLevel[] = ["default", ...supportedThinkingLevels(model)];
  const defaultMarkFor = (value = model) => {
    const lowest = defaultThinkingEffort(value);
    const level = lowest === "none" ? "" : value?.effort.wire_levels?.[lowest] ?? lowest;
    return level ? ui(`默认（${level}）`, `Default (${level})`) : ui("默认", "Default");
  };
  const powerName = (value: PowerLevel) => value === "default" ? defaultMarkFor() : model?.effort.wire_levels?.[value] ? value === "max" ? `Max（${model.effort.wire_levels[value]}）` : model.effort.wire_levels[value] : effortName(value);
  const selected: PowerLevel = options.preset === "default" || options.effort === "none" ? "default" : options.effort;
  const effort = preview ?? selected;
  const topPalette = effort === "max" || effort === "ultra"
    || (effort === "xhigh" && levels[levels.length - 1] === "xhigh");
  const palette = topPalette ? "max" : effort === "high" || effort === "xhigh" ? "high" : "low";
  const lightningSupported = selected !== "default" && levels.includes(selected);
  const lightningActive = lightningOn && lightningSupported && effort === selected;
  const chatGptMax = effort === "max" && subscriptionProvider(provider) === "codex";
  const animated = lightningActive || effort === "ultra" || (effort === "max" && !chatGptMax);
  const chooseLevel = (value: PowerLevel) => {
    const base = {model:options.model,...(options.provider ? {provider:options.provider} : {})};
    choose(value === "default" ? defaultModelOptions(model ?? knownModel(options.model,provider),provider) : {...base,effort:value});
  };
  const index = Math.max(0, levels.indexOf(effort));
  const stepCount = Math.max(1, levels.length - 1);
  const sliderPosition = position ?? index / stepCount;
  const cancelDrag = () => { dragValue.current = null; setPreview(null); setPosition(null); };
  const trackPointer = (e: ReactPointerEvent<HTMLInputElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (e.clientX - rect.left - 16) / Math.max(1, rect.width - 32)));
    const next = levels[Math.round(fraction * (levels.length - 1))];
    dragValue.current = next; setPreview(next); setPosition(fraction);
  };
  const close = () => { cancelDrag(); setOpen(false); };
  const showCard = () => { setShowModels(false); requestAnimationFrame(() => modelButton.current?.focus({ preventScroll: true })); };
  const openDemand = () => {
    setEditingDemand(true);
    setBrowseLocal(false);
    setBrowseProvider(undefined);
    setSearch("");
    showCard();
  };
  const returnToLocal = () => {
    setEditingDemand(false);
    setBrowseLocal(true);
    setShowModels(true);
    setSearch("");
    requestAnimationFrame(() => demandButton.current?.focus({ preventScroll: true }));
  };
  const applyApiModel = (next: typeof options) => {
    if (local?.selecting) return;
    choose(next);
    if (!editingDemand) local?.selectApi();
    setBrowseLocal(false);
    setSearch("");
    showCard();
  };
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
      if (e.target instanceof HTMLSelectElement && window.CSS?.supports("selector(select:open)") && e.target.matches(":open")) return;
      e.preventDefault(); e.stopPropagation();
      if (showModels && (editingDemand || !local?.selected)) showCard();
      else if (editingDemand) returnToLocal();
      else { close(); trigger.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape, true); };
  }, [open, showModels, editingDemand, local?.selected]);
  useEffect(() => { if (disabled) close(); }, [disabled]);
  useEffect(() => { if (disabled || !localChoice) setLocalChoiceId(undefined); }, [disabled, localChoice]);
  useEffect(() => { cancelDrag(); }, [options.model, models]);
  useEffect(() => { setLightningOn(false); }, [provider, options.model, selected, lightningSupported]);
  useEffect(() => {
    if (!open || showModels || !animated) return;
    // Change playback rate without restarting the CSS timeline or jumping its phase.
    const syncSpeed = () => {
      for (const animation of effects.current?.getAnimations?.({ subtree: true }) ?? []) {
        if (["agent-meteor", "agent-aurora"].includes((animation as CSSAnimation).animationName)) {
          animation.updatePlaybackRate(lightningActive ? { default: 1, minimal: 1.8, low: 1.8, medium: 2.1, high: 2.4, xhigh: 2.8, max: 3.2, ultra: 3.2 }[effort] : 1.4);
          if (document.hidden) animation.pause();
          else if (animation.playState === "paused") animation.play();
        }
      }
    };
    syncSpeed();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    reduced?.addEventListener("change", syncSpeed);
    document.addEventListener("visibilitychange", syncSpeed);
    const observer = new MutationObserver(syncSpeed);
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    return () => { reduced?.removeEventListener("change", syncSpeed); document.removeEventListener("visibilitychange", syncSpeed); observer.disconnect(); };
  }, [open, showModels, effort, lightningActive, animated]);
  return <div className="agent-model-picker" ref={root} onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(); }}>
    <button ref={trigger} className="agent-model-trigger" aria-label={ui("模型与思考强度", "Model and reasoning")} aria-expanded={open} aria-controls={id} disabled={disabled}
      title={local?.selected || selected === "default" ? triggerName : `${triggerName} · ${powerName(selected)}`} onClick={() => { if (open) close(); else { setOpen(true); setEditingDemand(false); setShowModels(!!local?.selected); setBrowseLocal(!!local?.selected); setBrowseProvider(undefined); setSearch(""); } }}>
      <span>{triggerName}</span>{!local?.selected && selected !== "default" && <small data-effort={selected}>{powerName(selected)}</small>}
      <span className="agent-picker-chevron"><Icon name="chevron-down" size={14} /></span>
    </button>
    {(open || present) && <div className="agent-model-popover" data-open={open} data-on-demand={editingDemand} data-effort={effort} data-palette={palette} data-max={topPalette} data-animated={animated} data-lightning={lightningActive} id={id} role="dialog" aria-label={ui("模型与思考设置", "Model and reasoning settings")} aria-hidden={!open} inert={!open}>
      {showModels ? <div className="agent-model-page">
        <div className="agent-picker-heading">{(editingDemand || !local?.selected) && <button className="icon-btn" aria-label={ui("返回思考强度", "Back to reasoning")} onClick={showCard}>‹</button>}<span>{editingDemand ? ui("选择按需 API 模型", "Choose on-demand API model") : ui("选择模型", "Choose model")}</span><button className="icon-btn" aria-label={ui("关闭模型设置", "Close model settings")} onClick={() => { close(); trigger.current?.focus(); }}><Icon name="close" size={16}/></button></div>
        <div className="agent-provider-field"><select className="input agent-provider-select" aria-label={local && !editingDemand ? ui("模型来源", "Model source") : ui("API 服务商", "API provider")} value={browseLocal ? "local" : listProvider} disabled={local?.selecting} onChange={e => {
          const value = e.target.value;
          setBrowseLocal(value === "local");
          if (isAgentProvider(value)) {
            if (local) { setBrowseProvider(value); void settings.previewCatalog?.(value); }
            else if (value !== provider) choose(loadProviderOptions(value));
          }
          setCustomModel(""); setCustomName(""); setAdding(false); setSearch("");
        }}>{local && !editingDemand && <option value="local">{ui("本地模型", "Local model")}</option>}{AGENT_PROVIDERS.filter(({ id }) => editingDemand ? !isCliAgentProvider(id) : activeAgentProvider(id, access) === id)
          .map(({ id }) => <option key={id} value={id}>{pickerProviderName(id)}</option>)}</select>
          <span className="agent-provider-chevron" aria-hidden="true"><Icon name="chevron-down" size={16}/></span>
        </div>
        <input className="input agent-model-search" aria-label={ui("搜索模型", "Search models")} placeholder={ui("搜索所有服务商的模型", "Search models across providers")} value={search} onChange={e => setSearch(e.target.value)}/>
        <div className="agent-model-list" role="group" aria-label={ui("Agent 模型", "Agent models")}>
          {localRows.map(item => {
            const active = local?.selected && local.model?.id === item.id;
            return <div key={item.id} className="agent-model-entry"><button type="button" aria-label={`${ui("本地", "Local")} · ${item.name}`} aria-pressed={!!active} disabled={local?.selecting} onClick={() => {
              close();
              trigger.current?.focus({ preventScroll: true });
              if (!active) setLocalChoiceId(item.id);
            }}>
              <span>{item.name}</span>{active && <Icon name="check" size={16}/>}
            </button></div>;
          })}
          {!browseLocal && listProvider === provider && !model && options.model && <p className="agent-model-note">{options.model}{ui("（暂不可用）", " (unavailable)")}</p>}
          {searchModels.map((value, index) => {
            const active = (editingDemand || !local?.selected) && value.provider === provider && value.id === options.model;
            const defaultMark = supportedThinkingLevels(value).length || (active && selected === "default") ? defaultMarkFor(value) : undefined;
            const markId = `${id}-default-effort-${index}`;
            return <div key={`${value.provider}:${value.id}`} className="agent-model-entry">
              <button aria-label={value.name} aria-pressed={active} aria-describedby={defaultMark ? markId : undefined} title={`${pickerProviderName(value.provider)} · ${value.name} · ${value.input_modalities.includes("image") ? "支持文字与图片输入" : "文字输入"}`} onClick={() => applyApiModel(value.provider === provider ? modelOptions(options,value) : defaultModelOptions(value,value.provider))}>
                <span>
                  <span>{value.name}</span>
                  {defaultMark && <span id={markId} className="agent-model-default-mark">{defaultMark}</span>}
                  {isCliAgentProvider(value.provider) && value.id !== value.name && <small>{value.id}</small>}
                  {query && <small>{pickerProviderName(value.provider)}</small>}
                </span>
                {active && <Icon name="check" size={16}/>}
              </button>
              {value.custom && <button className="icon-btn" aria-label={`删除自定义模型 ${value.name}`} onClick={()=>settings.removeCustom?.(value.id,value.provider)}><Icon name="close" size={13}/></button>}
            </div>;
          })}
          {!localRows.length && !searchModels.length && <p className="agent-model-note" role="status">{browseLocal && !query
            ? ui("暂无可用的本地模型", "No local models available") : ui("没有匹配的模型", "No matching models")}</p>}
        </div>
        {browseLocal && !query && local && <div className="agent-picker-local-footer">{!local.selected && !local.models.length && <button type="button" className="btn btn-soft btn-sm" onClick={local.selectRules}>{ui("使用本地规则", "Use local rules")}</button>}{local.selected && <button ref={demandButton} type="button" className="btn btn-soft btn-sm agent-demand-shortcut" onClick={openDemand}>
          <span>{ui("按需 API", "On-demand API")}</span><small>{local.onDemand.models.find(row => row.id === local.onDemand.options.model)?.name ?? (local.onDemand.options.model || "选择模型")}</small><Icon name="chevron-down" size={14}/>
        </button>}{local.openSettings &&
          <button type="button" className="btn btn-ghost btn-sm agent-local-settings-shortcut" onClick={() => { close(); local.openSettings?.(); }}>{ui("本地模型设置", "Local model settings")}</button>}</div>}
        {!browseLocal && !isCliAgentProvider(listProvider) && <><button type="button" className="btn btn-sm btn-ghost agent-add-model" aria-expanded={adding} aria-controls={id + "-custom-model"} onClick={()=>setAdding(v=>!v)}>{adding ? ui("收起", "Collapse") : ui("添加自定义模型", "Add custom model")}</button>
        <form id={id + "-custom-model"} hidden={!adding} className="agent-custom-model" onSubmit={e => { e.preventDefault(); const id=customModel.trim(); if(!validModelId(id,listProvider)) return; if(settings.addCustom && !settings.addCustom(id,customName,listProvider)) return; applyApiModel(modelOptions(listProvider === provider ? options : loadProviderOptions(listProvider),knownModel(id,listProvider))); setCustomModel(""); setCustomName(""); setAdding(false); }}>
          <input className="input" aria-label={ui("自定义模型 ID", "Custom model ID")} placeholder={listProvider === "custom" ? ui("接口提供的模型 ID", "Model ID from the API") : ui("官方模型 ID", "Official model ID")} value={customModel} onChange={e => setCustomModel(e.target.value)} maxLength={128}/>
          <input className="input" aria-label={ui("自定义模型名称", "Custom model name")} placeholder={ui("显示名称（可选）", "Display name (optional)")} value={customName} onChange={e=>setCustomName(e.target.value)} maxLength={100}/>
          <button className="btn btn-sm btn-soft" disabled={!validModelId(customModel.trim(),listProvider)}>{ui("保存并使用", "Save and use")}</button>
        </form></>}
        {!browseLocal && listProvider === provider && isCliAgentProvider(provider) && settings.refreshing && <p className="agent-model-note" role="status">{ui("正在读取本机 CLI 模型目录…", "Reading local CLI models…")}</p>}
        {!browseLocal && listProvider === provider && settings.error && <p className="agent-model-note" role="status">{settings.error}{external && !isCliAgentProvider(provider) ? ui("，可手动填写模型 ID", ". You can enter a model ID manually.") : ""}</p>}
      </div> : <div className="agent-power-card">
        {editingDemand && <div className="agent-picker-heading"><span>{ui("按需 API", "On-demand API")}</span><button type="button" className="icon-btn" aria-label={ui("返回本地模型", "Back to local model")} onClick={returnToLocal}>‹</button><button type="button" className="icon-btn" aria-label={ui("关闭模型设置", "Close model settings")} onClick={() => { close(); trigger.current?.focus(); }}><Icon name="close" size={16}/></button></div>}
        <div className="agent-power-heading">
          <button className="agent-power-bolt" aria-label={ui("切换闪电动效", "Toggle lightning animation")} aria-pressed={lightningActive} disabled={disabled || !lightningSupported || preview !== null} title={!lightningSupported ? ui("选择可用思考档位后可点亮闪电", "Select a reasoning level to enable lightning") : `${lightningActive ? "熄灭" : "点亮"}闪电，思考强度仍为 ${powerName(selected)}`} onClick={() => setLightningOn(value => !value)}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d="m13 2-10 12h8l-1 8L21 9h-8l1-7Z"/></svg></button>
          <strong key={effort} className="agent-power-label">{pickerProviderName(provider)}</strong>
          <button className="icon-btn agent-power-reset" aria-label={ui("重置思考强度", "Reset reasoning effort")} title={ui("重置思考强度", "Reset reasoning effort")} disabled={disabled || !model} onClick={() => { cancelDrag(); chooseLevel("default"); }}><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 10a8 8 0 1 1 0 5M4 4v6h6"/></svg></button>
        </div>
        <button ref={modelButton} className="agent-picker-model" onClick={() => { setBrowseLocal(false); setBrowseProvider(undefined); setShowModels(true); }} aria-label={ui("选择模型", "Choose model")}><span>{name}</span><span aria-hidden="true">›</span></button>
        {editingDemand && <div className="agent-demand-effort">{ui("思考强度", "Reasoning effort")} <strong>{powerName(effort)}</strong></div>}
        {<div className="agent-power-slider" data-dragging={preview !== null} data-keyboard={keyboardFocus} style={{ "--power": sliderPosition } as CSSProperties}>
          <div className="agent-power-track" aria-hidden="true"><div className="agent-power-fill" ref={effects}><div className="agent-power-aurora"/><div className="agent-power-stars">{Array.from({length:lightningActive ? 15 : 10}, (_,i) => <i key={i} style={{ top:`${16+(i*29)%69}%`, animationDuration:`${7.6+i%4*1.3}s`, animationDelay:`${-(i*.97+.6)}s`, "--star-size":`${i%3===0?1.8:1.2}px`, "--star-rest":`${i<10 ? 6+i*9 : 11+(i-10)*17}%` } as CSSProperties}/>)}</div></div></div>
          <div className="agent-power-stops" aria-hidden="true">{levels.map(value => <i key={value}/>)}</div>
          <span className="agent-power-thumb" aria-hidden="true"/>
          <input ref={slider} type="range" min={0} max={Math.max(0,levels.length-1)} step={1} value={index} aria-label={ui("思考强度", "Reasoning effort")} aria-valuetext={powerName(effort)} disabled={disabled || !model || levels.length<2}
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
        </div>}

        {provider === "openai" && !usesChatCompletionTools(options) && <p className="agent-model-note">{ui("此模型在当前 API 通道支持对话。工作台工具可使用 GPT-5.4 Mini。", "This model supports chat. Use GPT-5.4 Mini for workspace tools.")}</p>}
        {!model && <p className="agent-picker-error" role="status">{ui("当前模型暂不可用，请选择其他模型", "The current model is unavailable. Choose another model.")}</p>}
      </div>}

    </div>}
    {!disabled && localChoice && local && <LocalChangeConfirmation kind="model"
      current={local.selected ? local.model?.name ?? ui("本地规则", "Local rules") : name} next={localChoice.name}
      cancel={() => setLocalChoiceId(undefined)} confirm={() => { setLocalChoiceId(undefined); local.select(localChoice.id); }} />}
  </div>;
}
