import { useCallback, useState } from "react";

export const rhythmModes = [
  { value: "album", label: "保留 · 跟随专辑封面", detail: "随当前歌曲封面换色" },
  { value: "fixed", label: "保留 · 固定色", detail: "勃艮第红与暖琥珀金固定律动" },
  { value: "off", label: "不保留", detail: "关闭播放岛和播放器背景的律动" },
] as const;
export type MusicRhythmMode = typeof rhythmModes[number]["value"];
const storageKey = "wb_music_rhythm";

export function useRhythmMode(showToast: (message: string) => void) {
  const [mode, setMode] = useState<MusicRhythmMode>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return rhythmModes.find(option => option.value === saved)?.value ?? "album";
    } catch { return "album"; }
  });
  const choose = useCallback((value: MusicRhythmMode) => {
    try {
      localStorage.setItem(storageKey, value);
      setMode(value);
      return true;
    } catch { showToast("律动光效设置保存失败，请重试。"); return false; }
  }, [showToast]);
  return [mode, choose] as const;
}
