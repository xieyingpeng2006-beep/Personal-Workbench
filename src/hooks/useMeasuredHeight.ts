import { useLayoutEffect, useState, type RefObject } from "react";

/** Observe the actual wrapping controls instead of assuming a fixed drawer inset. */
export function useMeasuredHeight(ref: RefObject<HTMLElement | null>, active: boolean, fallback = 88) {
  const [height, setHeight] = useState(fallback);
  useLayoutEffect(() => {
    if (!active || !ref.current) return;
    const node = ref.current;
    let frame = 0;
    const measure = () => { frame = 0; const value = Math.ceil(node.getBoundingClientRect().height); if (value > 0) setHeight(previous => previous === value ? previous : value); };
    // Publish outside ResizeObserver's delivery cycle to avoid a resize/write
    // feedback loop when the dock wraps and reserves page space.
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(node);
    window.addEventListener("resize", schedule);
    return () => { cancelAnimationFrame(frame); observer?.disconnect(); window.removeEventListener("resize", schedule); };
  }, [ref, active]);
  return height;
}
