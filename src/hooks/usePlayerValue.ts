import { useCallback, useRef, useSyncExternalStore } from "react";
import { player } from "../lib/player";

const subscribe = (notify: () => void) => player.sub(notify);
/** Primitive/reference selectors keep unrelated audio events out of React renders. */
export function usePlayerValue<T>(select: () => T): T {
  const selector = useRef(select);
  selector.current = select;
  const snapshot = useCallback(() => selector.current(), []);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
