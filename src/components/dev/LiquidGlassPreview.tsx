import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LiquidGlass } from "../ui/LiquidGlass";
import { Icon } from "../../lib/icons";
import "../../styles/liquid-glass-preview.css";

const defaults = { distortion: 3, aberration: 1, blur: 3, tintOpacity: .07 };
type Parameters = typeof defaults;

function Comparison({ shape, parameters, moving, grid, dark }: { shape: "capsule" | "sidebar"; parameters: Parameters; moving: boolean; grid: boolean; dark: boolean }) {
  const scrolls = useRef<(HTMLDivElement | null)[]>([]);
  const [selected, setSelected] = useState(0);
  const synchronize = (index: number) => {
    const source = scrolls.current[index], other = scrolls.current[1 - index];
    if (source && other && Math.abs(other.scrollTop - source.scrollTop) > .5) other.scrollTop = source.scrollTop;
  };
  return <section className="lg-example" aria-label={shape === "capsule" ? "385 × 170 胶囊对比" : "80 × 440 侧边栏对比"}>
    <div className="lg-example-title"><h2>{shape === "capsule" ? "01 / 完全胶囊" : "02 / 悬浮侧栏"}</h2><span>{shape === "capsule" ? "385 × 170 px" : "80 × 440 px"}</span></div>
    <div className="lg-comparison">
      {(["blur", "liquid"] as const).map((variant, index) => <article key={variant} className={`lg-sample lg-sample-${shape}`} data-mode={dark ? "dark" : "light"}>
        <div className="lg-scene-scroll" tabIndex={0} aria-label={`${variant === "blur" ? "基础模糊" : "液态玻璃"}${shape === "capsule" ? "胶囊" : "侧栏"}背景，滚动查看折射`}
          ref={el => { scrolls.current[index] = el; }} onScroll={() => synchronize(index)}>
          <div className={`lg-scene ${moving ? "is-moving" : ""} ${grid ? "has-grid" : ""}`}>
            <div className="lg-colour lg-colour-one" /><div className="lg-colour lg-colour-two" /><div className="lg-colour lg-colour-three" />
            {Array.from({ length: 9 }, (_, i) => <div className="lg-scene-mark" key={i}><span>{String(i + 1).padStart(2, "0")} / SPECTRUM</span><strong>{i % 2 ? "REFRACTION" : "GLASS & LIGHT"}</strong><div /></div>)}
          </div>
        </div>
        <div className="lg-sample-label"><span>{variant === "blur" ? "基础模糊" : "液态玻璃"}</span><small>{variant === "blur" ? `Blur ${parameters.blur}px` : "SVG · 折射 + RGB 色散"}</small></div>
        <LiquidGlass className={`lg-specimen lg-specimen-${shape}`} variant={variant} {...parameters}>
          {shape === "capsule" ? <div className="lg-capsule-content"><Icon name="music" size={30} /><div className="lg-caption"><strong>Liquid Glass</strong><span>光线流过，文字依然清晰。</span></div></div>
            : <nav className="lg-sidebar-content" aria-label={`${variant} 示例侧栏`}>
              {(["cal", "star", "apps", "ai", "gear"] as const).map((name, i) => <button key={name} className={selected === i ? "is-selected" : ""} aria-label={`示例入口 ${i + 1}`} aria-pressed={selected === i} onClick={() => setSelected(i)}><Icon name={name} size={22} /></button>)}
            </nav>}
        </LiquidGlass>
        <span className="lg-scroll-hint">在此滚动背景 ↓</span>
      </article>)}
    </div>
  </section>;
}

function Preview({ onClose }: { onClose: () => void }) {
  const [parameters, setParameters] = useState(defaults);
  const [moving, setMoving] = useState(false), [grid, setGrid] = useState(true), [dark, setDark] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    // The player and music dialogs can be body portals. Keep them mounted but inert too.
    const siblings = new Map<HTMLElement, boolean>();
    const suspendSibling = (node: Node) => {
      if (!(node instanceof HTMLElement) || node === panel.current || siblings.has(node)) return;
      siblings.set(node, node.inert ?? false); node.inert = true;
    };
    Array.from(document.body.children).forEach(suspendSibling);
    const portalObserver = new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(suspendSibling)));
    portalObserver.observe(document.body, { childList: true });
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); onClose(); }
      if (event.key !== "Tab") return;
      const focusable = Array.from(panel.current?.querySelectorAll<HTMLElement>("button, input, [tabindex='0'], a[href]") ?? []);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", keydown, true);
    return () => { document.removeEventListener("keydown", keydown, true); portalObserver.disconnect(); siblings.forEach((inert, node) => { node.inert = inert; }); document.body.style.overflow = previousOverflow; previousFocus?.focus(); };
  }, [onClose]);
  const control = (key: keyof Parameters, label: string, max: number, step: number, unit = "") => <label className="lg-control">
    <span>{label}<output>{parameters[key]}{unit}</output></span>
    <input aria-label={label} type="range" min="0" max={max} step={step} value={parameters[key]} onChange={event => setParameters(p => ({ ...p, [key]: Number(event.target.value) }))} />
  </label>;
  return createPortal(<div ref={panel} className="lg-preview" role="dialog" aria-modal="true" aria-labelledby="lg-preview-title">
    <header className="lg-preview-header"><div><span className="lg-eyebrow">MATERIAL LAB / P4.5</span><h1 id="lg-preview-title">液态玻璃 · 材质预览</h1><p>滚动同一片背景，观察玻璃边缘的弯折与细微色散。</p></div>
      <button className="lg-close" onClick={onClose}>返回工作台 <Icon name="close" size={16} /></button></header>
    <div className="lg-preview-body">
      <div className="lg-controls">
        {control("distortion", "扭曲", 5, .1)}{control("aberration", "色差", 3, .1)}{control("blur", "模糊", 12, .5, "px")}{control("tintOpacity", "染色透明度", .2, .01)}
        <div className="lg-fixed-values"><span>Tint <b>#f7ffe0</b></span><span>Saturation <b>1.0</b></span></div>
      </div>
      <div className="lg-toolbar"><div><button aria-pressed={moving} onClick={() => setMoving(!moving)}>{moving ? "暂停背景移动" : "自动移动背景"}</button><button aria-pressed={dark} onClick={() => setDark(!dark)}>{dark ? "切换明亮背景" : "切换深色背景"}</button><label><input type="checkbox" checked={grid} onChange={event => setGrid(event.target.checked)} /> 显示网格</label></div><button onClick={() => { setParameters(defaults); setMoving(false); setGrid(true); setDark(false); }}>重置参数</button></div>
      <Comparison shape="capsule" parameters={parameters} moving={moving} grid={grid} dark={dark} />
      <Comparison shape="sidebar" parameters={parameters} moving={moving} grid={grid} dark={dark} />
      <footer className="lg-preview-footer">独立开发预览 · SVG 背景折射 · 原生分辨率 · 点击侧栏图标可检验交互</footer>
    </div>
  </div>, document.body);
}

export default function LiquidGlassPreview() {
  const [open, setOpen] = useState(() => new URLSearchParams(window.location.search).get("preview") === "liquid-glass");
  // Stable callback keeps the focus/scroll ownership effect intact when controls change.
  const close = useRef(() => setOpen(false)).current;
  return <><button className="lg-dev-entry" onClick={() => setOpen(true)}>液态玻璃预览 <span>DEV</span></button>{open && <Preview onClose={close} />}</>;
}
