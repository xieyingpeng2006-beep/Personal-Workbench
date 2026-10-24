import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "../../lib/icons";

export function MusicDrawer({ title, children, onClose, returnFocus, side = "right" }: {
  title: string; children: ReactNode; onClose: () => void; returnFocus: HTMLElement | null; side?: "left" | "right";
}) {
  const close = useRef(onClose), previous = useRef(returnFocus), node = useRef<HTMLElement>(null);
  close.current = onClose; previous.current = returnFocus;
  useEffect(() => {
    node.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      // A higher modal owns Escape while editing metadata or choosing a file.
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault(); event.stopPropagation(); close.current();
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      if (previous.current?.isConnected) previous.current.focus();
      else document.querySelector<HTMLButtonElement>('.mp-mask:not(.hidden) .mp-bar [title="列表"]')?.focus();
    };
  }, []);
  return <aside ref={node} className={`music-drawer music-drawer-${side} island-surface`} role="dialog" aria-modal="false" aria-label={title}>
    <header className="music-drawer-heading"><h2>{title}</h2><button title="关闭抽屉" aria-label="关闭抽屉" onClick={onClose}><Icon name="close" size={18} /></button></header>
    <div className="music-drawer-content">{children}</div>
  </aside>;
}
