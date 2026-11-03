import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { installGlobalGlass } from "../../lib/globalGlass";
import { LiquidGlassFilter, type GlassGeometry } from "./LiquidGlassFilter";
import "../../styles/global-liquid-glass.css";

export function GlobalLiquidGlass() {
  const [geometries, setGeometries] = useState<GlassGeometry[]>([]);
  const prefix = "wb-liquid-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  useEffect(() => installGlobalGlass(setGeometries, prefix), [prefix, installGlobalGlass]);
  return createPortal(<svg className="global-liquid-glass-defs" aria-hidden="true" focusable="false">
    <defs>{geometries.map(geometry => <LiquidGlassFilter key={geometry.id} {...geometry} />)}</defs>
  </svg>, document.body);
}
