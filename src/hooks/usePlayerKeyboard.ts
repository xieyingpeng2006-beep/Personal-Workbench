import { useEffect, type RefObject } from "react";
import { player } from "../lib/player";
import { PlayerKeyboard } from "../lib/playerKeyboard";

export function usePlayerKeyboard(open: boolean, root: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (!open) return;
    const keyboard = new PlayerKeyboard(player, () => !!root.current?.isConnected && !root.current.classList.contains("hidden"));
    return () => keyboard.dispose();
  }, [open, root, player]);
}
