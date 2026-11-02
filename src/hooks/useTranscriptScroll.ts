import { useEffect, useRef, useState } from "react";

/** One scroll write per paint. Content growth never interrupts reading older messages. */
export function useTranscriptScroll(sessionId: string) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const frame = useRef(0);
  const [detached, setDetached] = useState(false);
  const setFollowing = (value: boolean) => {
    following.current = value;
    setDetached(!value);
  };
  const schedule = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const el = viewport.current;
      if (el && following.current) el.scrollTop = el.scrollHeight;
    });
  };
  const jumpToBottom = () => { setFollowing(true); schedule(); };
  useEffect(() => {
    const el = viewport.current, transcript = content.current;
    if (!el || !transcript) return;
    let lastTop = el.scrollTop, touchY = 0;
    const scroll = () => {
      const bottom = el.scrollHeight - el.clientHeight - el.scrollTop <= 24;
      // Content arriving between a wheel gesture and this event cannot re-enable following.
      if (bottom) setFollowing(true);
      else if (el.scrollTop < lastTop) setFollowing(false);
      lastTop = el.scrollTop;
    };
    const wheel = (e: WheelEvent) => { if (e.deltaY < 0) setFollowing(false); };
    const touchStart = (e: TouchEvent) => { touchY = e.touches[0]?.clientY ?? 0; };
    const touchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? touchY;
      if (y > touchY) setFollowing(false);
      touchY = y;
    };
    const key = (e: KeyboardEvent) => { if (["ArrowUp", "PageUp", "Home"].includes(e.key)) setFollowing(false); };
    const observer = new ResizeObserver(schedule);
    observer.observe(transcript); observer.observe(el);
    el.addEventListener("scroll", scroll, { passive:true });
    el.addEventListener("wheel", wheel, { passive:true });
    el.addEventListener("touchstart", touchStart, { passive:true });
    el.addEventListener("touchmove", touchMove, { passive:true });
    el.addEventListener("keydown", key);
    jumpToBottom();
    return () => {
      observer.disconnect(); cancelAnimationFrame(frame.current); frame.current = 0;
      el.removeEventListener("scroll", scroll); el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchstart", touchStart); el.removeEventListener("touchmove", touchMove); el.removeEventListener("keydown", key);
    };
  }, [sessionId]);
  return { viewport, content, detached, jumpToBottom, schedule };
}
