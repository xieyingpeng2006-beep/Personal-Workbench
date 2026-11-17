import "../../styles/musicPlatformIcon.css";
import { Icon } from "../../lib/icons";
import type { SourceId } from "../../lib/music/types";

type Platform = "netease" | "kugou" | "qqmusic";
export const musicPlatforms: Record<Platform, { name: string; file: string }> = {
  netease: { name: "网易云音乐", file: "netease.ico" },
  kugou: { name: "酷狗音乐", file: "kugou-logo.png" },
  qqmusic: { name: "QQ 音乐", file: "qqmusic.ico" },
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

export function MusicSourceIcon({ source }: { source: SourceId }) {
  return source === "local"
    ? <span className="music-local-icon" aria-hidden="true"><Icon name="folder" size={14} /></span>
    : <MusicPlatformIcon platform={source} size={16} decorative />;
}
