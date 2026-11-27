import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { type AppEntry, normalizeAppTarget } from "../lib/apps";
import { applicationIcon, appIconLookup, categoryIcon, lookupAppIcon } from "../lib/appIcons";
import { Icon } from "../lib/icons";
import { validAppIcon } from "../lib/appIconUpload";

const logos: Record<string, string> = {
  iqiyi: "video.svg",
  youku: "video.svg",
  tencent: "video.svg",
  bilibili: "video.svg",
  netease: "music.svg",
  qqmusic: "music.svg",
  kugou: "music.svg",
  chatgpt: "assistant.svg",
  deepseek: "assistant.svg",
  kimi: "assistant.svg",
  doubao: "assistant.svg",
};

function monochromeBackdrop(image: HTMLImageElement): string | undefined {
  const size = 16;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.drawImage(image, 0, 0, size, size);
  const pixels = context.getImageData(0, 0, size, size).data;
  let visible = 0, dark = 0, light = 0;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (pixels[offset + 3] < 128) continue;
    visible++;
    const [red, green, blue] = pixels.subarray(offset, offset + 3);
    if (Math.max(red, green, blue) < 80) dark++;
    if (Math.min(red, green, blue) > 200) light++;
  }
  if (visible === 0 || visible > size * size * 0.9) return;
  if (dark / visible > 0.9) return "#f6f8fa";
  if (light / visible > 0.9) return "#25354b";
}

export function AppBrandIcon({ app, size = 20, lookup = true }: { app: AppEntry; size?: number; lookup?: boolean }) {
  const identity = applicationIcon(app);
  const { target, localName } = appIconLookup(app);
  const custom = validAppIcon(app.iconData) ? app.iconData : undefined;
  const automatic = normalizeAppTarget(app.autoIconTarget ?? "") === target && validAppIcon(app.autoIconData) ? app.autoIconData : undefined;
  const [resolved, setResolved] = useState<{ target: string; localName?: string; icon: string | null }>();
  const [failed, setFailed] = useState<string[]>([]);
  const [backdrop, setBackdrop] = useState<{ source: string; color: string }>();
  useEffect(() => {
    if (!lookup || !target || custom || !isTauri()) return;
    let mounted = true;
    void lookupAppIcon(target, localName)
      .then(icon => { if (mounted) setResolved({ target, localName, icon }); })
      .catch(() => {});
    return () => { mounted = false; };
  }, [target, localName, lookup, custom, automatic]);
  const live = resolved?.target === target && resolved.localName === localName ? resolved.icon : undefined;
  const bundled = logos[identity] ? `/brands/${logos[identity]}` : undefined;
  const src = [custom, live, automatic, bundled].find(value => value && !failed.includes(value));
  if (!src) return <Icon name={categoryIcon(app.category)} size={size} />;
  const variant = src === bundled ? identity : src === custom ? "custom" : "detected";
  const backgroundColor = variant === "detected" && backdrop?.source === src ? backdrop.color : undefined;
  return <img key={src} className={`brand-icon brand-icon-${variant}`} src={src}
    width={size} height={size} style={{ width: size, height: size, backgroundColor }} data-icon={identity}
    alt="" aria-hidden="true" draggable={false}
    onLoad={event => {
      if (variant !== "detected") return;
      const color = monochromeBackdrop(event.currentTarget);
      if (color) setBackdrop({ source: src, color });
    }}
    onError={() => setFailed(previous => [...previous.slice(-3), src])} />;
}
