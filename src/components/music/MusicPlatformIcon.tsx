import "../../styles/musicPlatformIcon.css";
import { APP_ICON_PATH } from "../../lib/constants";
import { musicSourceLabels, type SourceId } from "../../lib/music/types";

type Platform = "netease" | "kugou" | "qqmusic";
export const musicPlatforms: Record<Platform, { name: string; file: string }> = {
  netease: { name: musicSourceLabels.netease, file: "music.svg" },
  kugou: { name: musicSourceLabels.kugou, file: "music.svg" },
  qqmusic: { name: musicSourceLabels.qqmusic, file: "music.svg" },
};

export function MusicPlatformIcon({ platform, size = 24, decorative = false }: { platform: Platform; size?: number; decorative?: boolean }) {
  const brand = musicPlatforms[platform];
  return <span className="music-platform-icon" data-platform={platform} style={{ width: size, height: size }} title={brand.name}>
    <img src={`/brands/${brand.file}`} alt={decorative ? "" : brand.name} aria-hidden={decorative || undefined} width={size} height={size} draggable={false} />
  </span>;
}

export function MusicPlatformBadge({ platform }: { platform: Platform }) {
  return <span className="music-platform-badge" data-platform={platform}>
    <MusicPlatformIcon platform={platform} size={20} decorative />
    <span>{musicPlatforms[platform].name}</span>
  </span>;
}

/** 本地曲库统一使用应用品牌图标（时弦 Logo），在线平台保持原色品牌图标。 */
export function MusicSourceIcon({ source, size = 16 }: { source: SourceId; size?: number }) {
  return source === "local"
    ? <span className="music-local-icon music-app-icon" style={{ width: size, height: size }} aria-hidden="true">
        <img src={APP_ICON_PATH} alt="" width={size} height={size} draggable={false} />
      </span>
    : <MusicPlatformIcon platform={source} size={size} decorative />;
}

export function MusicSourceTag({ source }: { source: string }) {
  if (!Object.prototype.hasOwnProperty.call(musicSourceLabels, source)) return null;
  const id = source as SourceId;
  return <span className="music-source-tag" data-platform={id}><MusicSourceIcon source={id} size={14} /><span>{musicSourceLabels[id]}</span></span>;
}
