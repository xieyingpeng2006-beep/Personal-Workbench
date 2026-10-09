import { useEffect, useRef } from "react";
import { player } from "../lib/player";
import { SystemControls } from "../lib/systemControls";

export function useSystemControls(onError: (message: string) => void) {
  const callback = useRef(onError);
  callback.current = onError;
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const bridge = new SystemControls(player, message => callback.current(message));
    return () => bridge.dispose();
  }, [player]);
}
