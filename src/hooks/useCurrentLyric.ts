import { useCallback, useSyncExternalStore } from "react";
import { activeLyricIndex } from "../lib/music/lrc";
import { player } from "../lib/player";

export function useCurrentLyric(lines: readonly { time: number }[], visible: boolean) {
  const snapshot = useCallback(() => {
    if (!visible || !lines.length) return -1;
    const time = player.lyricTime;
    return time < lines[0].time ? -1 : activeLyricIndex(lines, time);
  }, [lines, visible]);
  const subscribe = useCallback((notify: () => void) => {
    if (!visible || !lines.length) return () => {};
    let frame = 0;
    const running = () => !document.hidden && player.playing && !player.loading
      && player.audio.readyState >= 3 && !player.audio.seeking;
    const tick = () => {
      frame = 0;
      notify();
      schedule();
    };
    const schedule = () => {
      if (running()) {
        if (!frame) frame = requestAnimationFrame(tick);
      } else if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    };
    const sync = () => { notify(); schedule(); };
    const audio = player.audio;
    const events = ["playing", "waiting", "seeking", "seeked"] as const;
    const unsubscribe = player.sub(sync);
    for (const event of events) audio.addEventListener(event, sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      for (const event of events) audio.removeEventListener(event, sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [lines.length, visible]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
