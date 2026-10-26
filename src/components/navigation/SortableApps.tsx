import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import type { AppEntry } from "../../lib/apps";
import { AppBrandIcon } from "../AppBrandIcon";
import { Icon } from "../../lib/icons";

const reducedMotion = () => document.body.classList.contains("reduce-motion")
  || (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

/** Pointer movement only updates transforms. React and storage update once, on drop. */
export function SortableApps({ items, favorites = false, onReorder, onLaunch }: {
  items: AppEntry[]; favorites?: boolean;
  onReorder: (id: string, overId: string) => boolean; onLaunch: (app: AppEntry) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const cancel = useRef<(() => void) | null>(null);
  const suppressClickUntil = useRef(0);
  const [announcement, setAnnouncement] = useState("");
  // External edits, closing a category, switching rail and unmount must cancel the gesture.
  useEffect(() => () => cancel.current?.(), [items]);

  function begin(event: ReactPointerEvent, index: number) {
    if (event.button !== 0 || items.length < 2 || cancel.current) return;
    const target = event.target as HTMLElement;
    const handle = target.closest(".app-drag-handle");
    // Leave touch scrolling available on the launch button; the handle owns touch dragging.
    if (event.pointerType === "touch" && !handle) return;
    const container = root.current!;
    const scroll = container.closest<HTMLElement>(".nav")!;
    const nodes = Array.from(container.querySelectorAll<HTMLElement>(".sortable-app"));
    nodes.forEach(node => node.getAnimations?.().forEach(animation => animation.cancel()));
    const rects = nodes.map(node => node.getBoundingClientRect());
    const bounds = scroll.getBoundingClientRect();
    const initialScroll = scroll.scrollTop;
    const startX = event.clientX, startY = event.clientY, pointerId = event.pointerId;
    let x = startX, y = startY, active = false, over = index, frame = 0, lastTime = 0;
    let finished = false;
    const gap = rects.length > 1 ? rects[1].top - rects[0].bottom : 0;
    event.preventDefault();
    (handle as HTMLElement | null ?? nodes[index].querySelector("button"))?.focus({ preventScroll: true });

    function paint(time: number, schedule = true) {
      if (finished) return;
      const dt = Math.min(lastTime ? time - lastTime : 16, 32);
      lastTime = time;
      if (x >= bounds.left && x <= bounds.right) {
        const edge = 36;
        const speed = y < bounds.top + edge ? -Math.min(1, (bounds.top + edge - y) / edge)
          : y > bounds.bottom - edge ? Math.min(1, (y - bounds.bottom + edge) / edge) : 0;
        if (speed) scroll.scrollTop += speed * dt * .5;
      }
      const deltaScroll = scroll.scrollTop - initialScroll;
      const desiredTop = rects[index].top + y - startY + deltaScroll;
      const top = Math.max(rects[0].top, Math.min(rects[rects.length - 1].bottom - rects[index].height, desiredTop));
      const center = desiredTop + rects[index].height / 2;
      over = rects.filter((rect, i) => i !== index && center > rect.top + rect.height / 2).length;
      const order = nodes.map((_, i) => i);
      order.splice(index, 1); order.splice(over, 0, index);
      let nextTop = rects[0].top;
      for (const i of order) {
        const offset = i === index ? top - rects[i].top : nextTop - rects[i].top;
        nodes[i].style.transform = `translate3d(0,${offset}px,0)`;
        nextTop += rects[i].height + gap;
      }
      if (schedule) frame = requestAnimationFrame(paint);
    }

    function finish(commit: boolean, animate = true) {
      if (finished) return;
      if (active && commit) paint(performance.now(), false);
      finished = true;
      cancel.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", abort);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", abort);
      window.removeEventListener("resize", abort);
      const before = nodes.map(node => node.getBoundingClientRect().top);
      container.classList.remove("is-sorting");
      nodes.forEach(node => {
        node.classList.remove("is-dragged");
        node.style.removeProperty("transform");
      });
      if (!active) return;
      suppressClickUntil.current = performance.now() + 400;
      let saved = true;
      if (commit && over !== index) flushSync(() => { saved = onReorder(items[index].id, items[over].id); });
      if (animate && container.isConnected && !reducedMotion()) {
        nodes.forEach((node, i) => {
          const offset = before[i] - node.getBoundingClientRect().top;
          if (Math.abs(offset) > .5) node.animate?.([
            { transform: `translate3d(0,${offset}px,0)` }, { transform: "translate3d(0,0,0)" },
          ], { duration: 160, easing: "cubic-bezier(.2,.8,.2,1)" });
        });
      }
      if (animate) setAnnouncement(commit && saved ? `${items[index].name}，第 ${over + 1} 项，共 ${items.length} 项`
        : saved ? "已取消排序" : "排序保存失败，已恢复原顺序");
    }
    function move(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      x = e.clientX; y = e.clientY;
      if (!active && Math.hypot(x - startX, y - startY) >= 6) {
        active = true;
        container.classList.add("is-sorting");
        nodes[index].classList.add("is-dragged");
        frame = requestAnimationFrame(paint);
      }
      if (active) e.preventDefault();
    }
    function up(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      x = e.clientX; y = e.clientY;
      finish(x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom);
    }
    function abort() { finish(false); }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
    }
    cancel.current = () => finish(false, false);
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", abort);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", abort);
    window.addEventListener("resize", abort);
  }

  return <div ref={root} className={"sortable-apps" + (favorites ? " favorites" : "")}
    onClickCapture={event => {
      if (performance.now() < suppressClickUntil.current) { event.preventDefault(); event.stopPropagation(); }
    }}>
    {items.map((app, index) => <div className="sortable-app" key={app.id} data-app-id={app.id}
      onPointerDown={event => begin(event, index)} onDragStart={event => event.preventDefault()}>
      <button className={"nav-item app-item" + (favorites ? "" : " sub")} title={`${app.note || app.target}\n拖动调整顺序`}
        onClick={() => onLaunch(app)}>
        <AppBrandIcon app={app} size={favorites ? 19 : 18} /><span className="app-label">{app.name}</span>
        {favorites && <span className="app-star" aria-hidden="true"><Icon name="star" size={11} /></span>}
      </button>
      <button className="app-drag-handle" aria-label={`调整${app.name}顺序`} title="拖动排序；方向键上下移动"
        aria-disabled={items.length < 2} onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault(); event.stopPropagation();
          if (cancel.current) return;
          const next = index + (event.key === "ArrowUp" ? -1 : 1);
          if (items[next] && onReorder(app.id, items[next].id)) setAnnouncement(`${app.name}，第 ${next + 1} 项，共 ${items.length} 项`);
        }}><svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true">
          {[3, 8, 13].flatMap(cy => [3, 7].map(cx => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1" fill="currentColor" />))}
        </svg></button>
    </div>)}
    <span className="visually-hidden" role="status" aria-live="polite">{announcement}</span>
  </div>;
}
