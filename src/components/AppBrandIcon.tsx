import { useState } from "react";
import { type AppEntry, normalizeAppTarget } from "../lib/apps";
import { applicationIcon, categoryIcon } from "../lib/appIcons";
import { Icon } from "../lib/icons";
import { validAppIcon } from "../lib/appIconUpload";

const logos: Record<string, string> = {
  iqiyi: "iqiyi.ico", youku: "youku.ico", tencent: "tencent.ico", bilibili: "bilibili.svg",
  netease: "neteasecloudmusic.svg", qqmusic: "qqmusic.ico", kugou: "kugou.ico",
  chatgpt: "openai.svg", deepseek: "deepseek-color.svg", kimi: "kimi-color.svg", doubao: "doubao-color.svg",
};

export function AppBrandIcon({ app, size = 20 }: { app: AppEntry; size?: number }) {
  const identity = applicationIcon(app);
  const custom = validAppIcon(app.iconData) ? app.iconData : undefined;
  const automatic = normalizeAppTarget(app.autoIconTarget ?? "") === normalizeAppTarget(app.target) && validAppIcon(app.autoIconData) ? app.autoIconData : undefined;
  const src = custom ?? automatic ?? (logos[identity] ? `/brands/${logos[identity]}` : undefined);
  const [failed, setFailed] = useState<string>();
  if (!src || failed === src) return <Icon name={categoryIcon(app.category)} size={size} />;
  return <img className={`brand-icon brand-icon-${custom ? "custom" : identity}`} src={src}
    width={size} height={size} style={{ width: size, height: size }} data-icon={identity}
    alt="" aria-hidden="true" draggable={false} onError={() => setFailed(src)} />;
}
