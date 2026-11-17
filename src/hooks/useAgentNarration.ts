import { useCallback, useEffect, useRef, useState } from "react";
import { RequestScope } from "../lib/requests";

export function useAgentNarration(sessionId: string, onError: (message: string) => void) {
  const scope = useRef(new RequestScope());
  const output = useRef<{ element: HTMLAudioElement; url: string } | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const activeRef = useRef<number | null>(null);
  const release = useCallback(() => {
    scope.current.cancel();
    const current = output.current;
    output.current = null;
    if (current) {
      current.element.pause();
      current.element.removeAttribute("src");
      URL.revokeObjectURL(current.url);
    }
    activeRef.current = null;
  }, []);
  const stop = useCallback(() => { release(); setActive(null); }, [release]);
  useEffect(() => {
    stop();
    return release;
  }, [sessionId, stop, release]);

  const read = useCallback(async (index: number, text: string) => {
    const toggleOff = activeRef.current === index;
    stop();
    if (toggleOff) return;
    const id = scope.current.start();
    activeRef.current = index;
    setActive(index);
    try {
      const data = await scope.current.invoke<string>(id, "deepseek_speech", { text });
      const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
      const element = new Audio(url);
      output.current = { element, url };
      element.onended = () => { if (scope.current.isCurrent(id)) stop(); };
      element.onerror = () => { if (scope.current.isCurrent(id)) { stop(); onError("无法播放朗读音频。"); } };
      await element.play();
    } catch (error) {
      if (scope.current.isCurrent(id)) { stop(); onError("朗读失败：" + String(error)); }
    }
  }, [stop, onError]);
  return { active, read };
}
