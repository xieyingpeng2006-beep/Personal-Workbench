import { useLayoutEffect, type RefObject } from "react";

type AnchorRef = RefObject<HTMLElement | null>;
export function useAnchoredBubble(open: boolean, trigger: AnchorRef, panel: AnchorRef, initialFocus: AnchorRef,
  setOpen: (open: boolean) => void, disabled?: boolean) {
  useLayoutEffect(() => {
    const button = trigger.current;
    const bubble = panel.current;
    if (!open) return;
    if (disabled) { setOpen(false); return; }
    if (!button || !bubble) return;

    const position = (event?: Event) => {
      const anchor = button.getBoundingClientRect();
      const scroller = event?.target;
      if (scroller instanceof Element && scroller.contains(button)) {
        const bounds = scroller.getBoundingClientRect();
        if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) {
          setOpen(false);
          return;
        }
      }
      const { width, height } = bubble.getBoundingClientRect();
      const edge = 12, gap = 8;
      const above = anchor.bottom + gap + height > window.innerHeight - edge &&
        anchor.top > window.innerHeight - anchor.bottom;
      const alignRight = anchor.right - width;
      const left = Math.max(edge, Math.min(alignRight >= edge ? alignRight : anchor.left, window.innerWidth - width - edge));
      const top = above ? anchor.top - gap - height : anchor.bottom + gap;
      bubble.style.left = `${left}px`;
      bubble.style.top = `${Math.max(edge, Math.min(top, window.innerHeight - height - edge))}px`;
      const arrow = Math.max(16, Math.min(anchor.left + anchor.width / 2 - left, width - 16));
      bubble.style.setProperty("--confirm-arrow", `${arrow}px`);
      bubble.dataset.side = above ? "above" : "below";
    };
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !bubble.contains(event.target) && !button.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.focus({ preventScroll: true });
    };
    position();
    initialFocus.current?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", closeOnEscape, true);
    document.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", closeOnEscape, true);
      document.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [open, trigger, panel, initialFocus, setOpen, disabled]);
}
