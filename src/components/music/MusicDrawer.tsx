import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../../lib/icons";

export function MusicDrawer({ open, side, title, children, onClose, onExited, returnFocus, restoreFocus }: {
  open: boolean; side: "left" | "right"; title: string; children: ReactNode;
  onClose: () => void; onExited?: () => void; returnFocus: HTMLElement | null; restoreFocus: boolean;
}) {
  const [present, setPresent] = useState(false);
  const node = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const actions = useRef({ onClose, onExited, returnFocus, restoreFocus });
  actions.current = { onClose, onExited, returnFocus, restoreFocus };

  useLayoutEffect(() => {
    if (!open) {
      if (wasOpen.current && actions.current.restoreFocus) {
        const trigger = actions.current.returnFocus;
        const fallback = document.querySelector<HTMLButtonElement>('.mp-mask:not(.hidden) .mp-bar [title="播放队列"]');
        (trigger?.isConnected && !trigger.closest('.mp-pure .mp-tabs') ? trigger : fallback)?.focus({ preventScroll: true });
      }
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    node.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      // A higher modal owns Escape while editing metadata or choosing a file.
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault(); event.stopPropagation(); actions.current.onClose();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [open]);

  useLayoutEffect(() => {
    if (open) { setPresent(true); return; }
    if (!present) return;
    const transitions = node.current?.getAnimations?.() ?? [];
    const finish = () => {
      setPresent(false);
      actions.current.onExited?.();
    };
    if (!transitions.length) { finish(); return; }
    let cancelled = false;
    // A reopen reverses the CSS transition and keeps this drawer mounted.
    void Promise.allSettled(transitions.map(transition => transition.finished)).then(() => { if (!cancelled) finish(); });
    return () => { cancelled = true; };
  }, [open, present]);

  if (!open && !present) return null;
  return <aside ref={node} className={`music-drawer music-drawer-${side} island-surface`}
    data-state={open ? "open" : "closing"} inert={!open} aria-hidden={!open || undefined}
    role="dialog" aria-modal="false" aria-label={title}>
    <header className="music-drawer-heading"><h2>{title}</h2><button title="关闭抽屉" aria-label="关闭抽屉" onClick={onClose}><Icon name="close" size={18} /></button></header>
    <div className="music-drawer-content">{children}</div>
  </aside>;
}
