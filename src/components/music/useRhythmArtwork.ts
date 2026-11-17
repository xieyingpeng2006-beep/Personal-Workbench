import { useEffect, useState, type CSSProperties } from "react";

type Palette = { hue: number; secondary: number; saturation: number };
const cache = new Map<string, Palette>();

/** Downsample just once per cover. Ignore very dark, neutral and transparent pixels. */
function sampleArtwork(image: HTMLImageElement): Palette | null {
  const size = 24;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  const bins = Array.from({ length: 12 }, (_, index) => ({ index, weight: 0, offset: 0, saturation: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
    const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min, light = (max + min) / 2;
    if (data[i + 3] < 128 || chroma < .09 || light < .08 || light > .94) continue;
    const saturation = chroma / (1 - Math.abs(2 * light - 1));
    const hue = (60 * (max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma) + 360) % 360;
    const rounded = Math.round(hue / 30);
    const bin = bins[rounded % 12];
    const weight = (.4 + chroma) * data[i + 3] / 255;
    bin.weight += weight;
    bin.offset += (hue - rounded * 30) * weight;
    bin.saturation += saturation * weight;
  }
  bins.sort((a, b) => b.weight - a.weight);
  const primary = bins[0];
  if (primary.weight < 3) return null;
  const hueFor = (bin: typeof primary) => Math.round((bin.index * 30 + bin.offset / bin.weight + 360) % 360);
  const other = bins.find(bin => {
    const distance = Math.abs(primary.index - bin.index);
    return distance >= 2 && distance <= 10 && bin.weight >= primary.weight * .36;
  });
  const hue = hueFor(primary);
  return {
    hue,
    secondary: other ? hueFor(other) : (hue + 27) % 360,
    saturation: Math.round(58 + 30 * primary.saturation / primary.weight),
  };
}

function safeArtworkUrl(raw: string) {
  if (!raw) return "";
  try {
    const url = new URL(raw, document.baseURI);
    if (/^(https?:|asset:|blob:)$/.test(url.protocol) || /^data:image\//i.test(url.href)) return url.href;
  } catch { /* Ignore malformed artwork. */ }
  return "";
}

export function useRhythmArtwork(rawUrl: string): CSSProperties | undefined {
  const url = safeArtworkUrl(rawUrl);
  const [result, setResult] = useState<{ url: string; palette: Palette | null }>();
  useEffect(() => {
    if (!url || cache.has(url)) return;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      let palette = null;
      try { palette = sampleArtwork(image); } catch { /* An unreadable cover can still tint the halo. */ }
      if (palette) {
        if (cache.size >= 12) cache.delete(cache.keys().next().value!);
        cache.set(url, palette);
      }
      setResult({ url, palette });
    };
    image.onerror = () => setResult({ url, palette: null });
    image.src = url;
    return () => { image.onload = image.onerror = null; image.removeAttribute("src"); };
  }, [url]);
  const palette = cache.get(url) ?? (result?.url === url ? result.palette : null);
  if (palette) return {
    "--rhythm-hue": palette.hue,
    "--rhythm-hue-secondary": palette.secondary,
    "--rhythm-saturation": `${palette.saturation}%`,
  } as CSSProperties;
  if (url && url === result?.url) {
    // Display the artwork in a blurred halo even when its server blocks pixel reads.
    return { "--rhythm-artwork": `url(${JSON.stringify(url)})` } as CSSProperties;
  }
}
