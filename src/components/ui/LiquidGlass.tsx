import { useEffect, useId, useRef, useState, type CSSProperties, type HTMLAttributes } from "react";
import { createLensMap } from "../../lib/liquidGlass";
import "../../styles/liquid-glass.css";
import { LiquidGlassFilter } from "./LiquidGlassFilter";

interface LiquidGlassProps extends HTMLAttributes<HTMLDivElement> {
  variant?: "liquid" | "blur";
  blur?: number;
  saturation?: number;
  distortion?: number;
  aberration?: number;
  tintOpacity?: number;
}

export function LiquidGlass({ children, className = "", style, variant = "liquid", blur = 3,
  saturation = 1, distortion = 3, aberration = 1, tintOpacity = .07, ...props }: LiquidGlassProps) {
  const ref = useRef<HTMLDivElement>(null);
  const id = "liquid-glass-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [geometry, setGeometry] = useState({ width: 0, height: 0, map: "", error: "" });
  useEffect(() => {
    const el = ref.current;
    if (!el || variant !== "liquid") return;
    let frame = 0, disposed = false, previous = "";
    const update = () => {
      if (disposed) return;
      const { width, height } = el.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      const key = `${width}:${height}:${dpr}`;
      if (key === previous) return;
      previous = key;
      try {
        setGeometry({ width, height, map: createLensMap(width, height, Math.min(width, height) / 2, dpr), error: "" });
      } catch (error) {
        setGeometry({ width, height, map: "", error: String(error) });
      }
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    window.addEventListener("resize", schedule);
    update();
    return () => { disposed = true; observer.disconnect(); window.removeEventListener("resize", schedule); cancelAnimationFrame(frame); };
  }, [variant]);
  const backdrop = `blur(${blur}px) saturate(${saturation})` + (variant === "liquid" && geometry.map ? ` url("#${id}")` : "");
  const material = { "--lg-tint-alpha": tintOpacity, ...style } as CSSProperties;
  return <div {...props} ref={ref} className={`liquid-glass ${className}`} style={material}
    data-glass-variant={variant} data-glass-ready={variant === "blur" || !!geometry.map}>
    {variant === "liquid" && geometry.map && <svg className="liquid-glass-defs" aria-hidden="true" focusable="false">
      <defs>
        <LiquidGlassFilter id={id} {...geometry} distortion={distortion} aberration={aberration} />
      </defs>
    </svg>}
    <div className="liquid-glass-backdrop" aria-hidden="true" style={{ backdropFilter: backdrop, WebkitBackdropFilter: backdrop }} />
    <div className="liquid-glass-finish" aria-hidden="true" />
    <div className="liquid-glass-content">{children}</div>
    {geometry.error && <span className="liquid-glass-error" role="alert">{geometry.error}</span>}
  </div>;
}
