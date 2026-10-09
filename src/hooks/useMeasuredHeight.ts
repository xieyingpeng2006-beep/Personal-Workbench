import { useLayoutEffect, useState, type RefObject } from "react";

/** Observe the actual wrapping controls instead of assuming a fixed drawer inset. */
export function useMeasuredHeight(ref: RefObject<HTMLElement | null>, active: boolean, fallback = 88) {
  const [height, setHeight] = useState(fallback);
  useLayoutEffect(() => {
    if (!active || !ref.current) return;
    const node = ref.current;
    const measure = () => { const value = Math.ceil(node.getBoundingClientRect().height); if (value > 0) setHeight(value); };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [ref, active]);
  return height;
}
