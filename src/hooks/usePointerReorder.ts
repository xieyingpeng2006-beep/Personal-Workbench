import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

/**
 * Pointer-driven row reordering for WebView2, where native drag/drop can be
 * intercepted before HTML5 drag events reach the page. Rows opt in with
 * `data-reorder-index`; interactive children never start a drag unless the
 * caller wires the handle handler.
 */
export function usePointerReorder({
  listRef,
  enabled,
  onReorder,
  threshold = 6,
  itemSelector = "[data-reorder-index]",
}: {
  listRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  onReorder: (fromIndex: number, toIndex: number) => void;
  threshold?: number;
  itemSelector?: string;
}) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const onReorderRef = useRef(onReorder);
  const enabledRef = useRef(enabled);
  const suppressClick = useRef(false);
  const suppressTimer = useRef<number | undefined>(undefined);
  const drag = useRef<{
    pointerId: number;
    from: number;
    target: number;
    startX: number;
    startY: number;
    lastY: number;
    active: boolean;
    row: HTMLElement | null;
    raf: number;
    cleanup: () => void;
  } | null>(null);

  onReorderRef.current = onReorder;
  enabledRef.current = enabled;

  const clearSuppress = useCallback(() => {
    suppressClick.current = false;
    if (suppressTimer.current !== undefined) {
      window.clearTimeout(suppressTimer.current);
      suppressTimer.current = undefined;
    }
  }, []);

  const stop = useCallback(() => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    current.cleanup();
    if (current.raf) cancelAnimationFrame(current.raf);
    try {
      if (current.row?.hasPointerCapture?.(current.pointerId)) {
        current.row.releasePointerCapture(current.pointerId);
      }
    } catch {
      /* Capturing may already be torn down by the browser. */
    }
    document.documentElement.classList.remove("mp-pointer-reordering");
    setDragIndex(null);
    setOverIndex(null);
  }, []);

  useEffect(() => {
    clearSuppress();
    if (!enabled) stop();
  }, [enabled, stop, clearSuppress]);

  useEffect(
    () => () => {
      clearSuppress();
      stop();
    },
    [stop, clearSuppress],
  );

  const begin = useCallback(
    (index: number, event: ReactPointerEvent<HTMLElement>, fromHandle: boolean) => {
      if (!enabledRef.current || drag.current) return;
      if (event.button !== 0 || event.isPrimary === false) return;
      const target = event.target as Element | null;
      if (!fromHandle && target?.closest("button,a,input,select,textarea,label,[role='button'],[role='menuitem'],[contenteditable='true']")) {
        return;
      }
      const list = listRef.current;
      const row = (target?.closest<HTMLElement>(itemSelector) ?? event.currentTarget.closest<HTMLElement>(itemSelector));
      if (!list || !row) return;

      const onMove = (native: PointerEvent) => {
        const current = drag.current;
        if (!current || native.pointerId !== current.pointerId) return;
        if (!current.active) {
          if (Math.hypot(native.clientX - current.startX, native.clientY - current.startY) < threshold) return;
          current.active = true;
          setDragIndex(current.from);
          setOverIndex(current.from);
          document.documentElement.classList.add("mp-pointer-reordering");
          try {
            row.setPointerCapture?.(current.pointerId);
          } catch {
            /* Window listeners still receive the gesture. */
          }
        }
        native.preventDefault();
        const next = targetIndex(list, itemSelector, native.clientY);
        if (next !== null && next !== current.target) {
          current.target = next;
          setOverIndex(next);
        }
      };

      const finish = (commit: boolean) => {
        const current = drag.current;
        if (!current) return;
        const { from, target: to, active } = current;
        stop();
        if (commit && active) {
          suppressClick.current = true;
          suppressTimer.current = window.setTimeout(clearSuppress, 350);
          if (to !== from) onReorderRef.current(from, to);
        }
      };

      const onUp = (native: PointerEvent) => {
        if (drag.current && native.pointerId === drag.current.pointerId) finish(true);
      };
      const onCancel = (native: PointerEvent) => {
        if (drag.current && native.pointerId === drag.current.pointerId) finish(false);
      };
      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
      };

      drag.current = {
        pointerId: event.pointerId,
        from: index,
        target: index,
        startX: event.clientX,
        startY: event.clientY,
        lastY: event.clientY,
        active: false,
        row,
        raf: 0,
        cleanup,
      };
      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);

      // Keep scrolling while the pointer rests near the edge of a scrollable list.
      const tick = () => {
        const current = drag.current;
        if (!current) return;
        if (current.active) {
          autoScroll(list, current.lastY);
          const next = targetIndex(list, itemSelector, current.lastY);
          if (next !== null && next !== current.target) {
            current.target = next;
            setOverIndex(next);
          }
        }
        current.raf = requestAnimationFrame(tick);
      };
      const rememberY = (native: PointerEvent) => {
        if (drag.current && native.pointerId === drag.current.pointerId) drag.current.lastY = native.clientY;
      };
      window.addEventListener("pointermove", rememberY);
      drag.current.raf = requestAnimationFrame(tick);
      const originalCleanup = cleanup;
      drag.current.cleanup = () => {
        originalCleanup();
        window.removeEventListener("pointermove", rememberY);
      };
    },
    [clearSuppress, itemSelector, listRef, stop, threshold],
  );

  const onRowPointerDown = useCallback(
    (index: number, event: ReactPointerEvent<HTMLElement>) => begin(index, event, false),
    [begin],
  );
  const onHandlePointerDown = useCallback(
    (index: number, event: ReactPointerEvent<HTMLElement>) => begin(index, event, true),
    [begin],
  );
  const onClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClick.current) return;
    event.preventDefault();
    event.stopPropagation();
  }, []);
  const onDoubleClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClick.current) return;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  return {
    dragIndex,
    overIndex,
    onRowPointerDown,
    onHandlePointerDown,
    onClickCapture,
    onDoubleClickCapture,
  };
}

function targetIndex(list: HTMLElement, selector: string, clientY: number): number | null {
  const rows = Array.from(list.querySelectorAll<HTMLElement>(selector));
  if (!rows.length) return null;
  let scroller: HTMLElement | null = list;
  while (scroller) {
    const style = getComputedStyle(scroller);
    const canScroll = (style.overflowY === "auto" || style.overflowY === "scroll") && scroller.scrollHeight > scroller.clientHeight + 1;
    if (canScroll) break;
    scroller = scroller.parentElement;
  }
  const bounds = scroller?.getBoundingClientRect();
  const visible = bounds
    ? rows.filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.height > 0 && rect.bottom > bounds.top && rect.top < bounds.bottom;
      })
    : rows;
  const candidates = visible.length ? visible : rows;
  let target = Number(candidates[0].dataset.reorderIndex ?? 0);
  for (const row of candidates) {
    const index = Number(row.dataset.reorderIndex);
    if (!Number.isFinite(index)) continue;
    const rect = row.getBoundingClientRect();
    if (rect.height <= 0) continue;
    if (clientY >= rect.top + rect.height / 2) target = index;
  }
  return target;
}

function autoScroll(list: HTMLElement, clientY: number) {
  let scroller: HTMLElement | null = list;
  while (scroller) {
    const style = getComputedStyle(scroller);
    const canScroll = (style.overflowY === "auto" || style.overflowY === "scroll") && scroller.scrollHeight > scroller.clientHeight + 1;
    if (canScroll) break;
    scroller = scroller.parentElement;
  }
  if (!scroller) return;
  const rect = scroller.getBoundingClientRect();
  const zone = Math.min(56, Math.max(28, rect.height / 4));
  let delta = 0;
  if (clientY < rect.top + zone) delta = -Math.min(18, Math.ceil((rect.top + zone - clientY) / 2));
  else if (clientY > rect.bottom - zone) delta = Math.min(18, Math.ceil((clientY - (rect.bottom - zone)) / 2));
  if (delta) scroller.scrollBy(0, delta);
}
