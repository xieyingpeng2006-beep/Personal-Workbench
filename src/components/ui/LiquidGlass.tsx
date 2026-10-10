import { useEffect, useId, useRef, useState, type CSSProperties, type HTMLAttributes } from "react";
import { createLensMap, glassScales } from "../../lib/liquidGlass";
import "../../styles/liquid-glass.css";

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
  const scales = glassScales(distortion, aberration, Math.min(geometry.width, geometry.height));
  const backdrop = `blur(${blur}px) saturate(${saturation})` + (variant === "liquid" && geometry.map ? ` url("#${id}")` : "");
  const material = { "--lg-tint-alpha": tintOpacity, ...style } as CSSProperties;
  return <div {...props} ref={ref} className={`liquid-glass ${className}`} style={material}
    data-glass-variant={variant} data-glass-ready={variant === "blur" || !!geometry.map}>
    {variant === "liquid" && geometry.map && <svg className="liquid-glass-defs" aria-hidden="true" focusable="false">
      <defs>
        <filter id={id} x="0" y="0" width={geometry.width} height={geometry.height}
          filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feImage href={geometry.map} x="0" y="0" width={geometry.width} height={geometry.height} preserveAspectRatio="none" result="lens" />
          <feTurbulence type="fractalNoise" baseFrequency=".018 .025" numOctaves="1" seed="8" result="microtexture" />
          {/* Perturb the lens field slightly, rather than displacing the whole background with noise. */}
          <feDisplacementMap in="lens" in2="microtexture" scale=".35" xChannelSelector="R" yChannelSelector="G" result="lensField" />
          {/* PNG's 128/255 is not .5. Correct it so the flat centre has exactly zero displacement. */}
          <feComponentTransfer in="lensField" result="centredLens">
            <feFuncR type="linear" slope="1.0039370078740157" intercept="-.003937007874015748" />
            <feFuncG type="linear" slope="1.0039370078740157" intercept="-.003937007874015748" />
          </feComponentTransfer>
          <feDisplacementMap in="SourceGraphic" in2="centredLens" scale={scales.red} xChannelSelector="R" yChannelSelector="G" result="redRefraction" />
          <feDisplacementMap in="SourceGraphic" in2="centredLens" scale={scales.green} xChannelSelector="R" yChannelSelector="G" result="greenRefraction" />
          <feDisplacementMap in="SourceGraphic" in2="centredLens" scale={scales.blue} xChannelSelector="R" yChannelSelector="G" result="blueRefraction" />
          <feColorMatrix in="redRefraction" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red" />
          <feColorMatrix in="greenRefraction" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green" />
          <feColorMatrix in="blueRefraction" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue" />
          <feComposite in="red" in2="green" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="redGreen" />
          <feComposite in="redGreen" in2="blue" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="rgb" />
          <feComposite in="rgb" in2="SourceGraphic" operator="in" />
        </filter>
      </defs>
    </svg>}
    <div className="liquid-glass-backdrop" aria-hidden="true" style={{ backdropFilter: backdrop, WebkitBackdropFilter: backdrop }} />
    <div className="liquid-glass-finish" aria-hidden="true" />
    <div className="liquid-glass-content">{children}</div>
    {geometry.error && <span className="liquid-glass-error" role="alert">{geometry.error}</span>}
  </div>;
}
