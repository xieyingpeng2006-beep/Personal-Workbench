/** Keep official artwork crisp without fetching multi-megabyte source photos. */
export function neteaseArtworkUrl(value: string): string {
  const normalized = value.trim();
  // Kugou rows expose art templates with both `{size}` and `%7Bsize%7D` markers.
  const address = (normalized.startsWith("//") ? "https:" + normalized : normalized)
    .replace(/\{size\}|%7Bsize%7D/gi, "480");
  try {
    const url = new URL(address);
    if (url.protocol === "https:" || url.protocol === "http:") {
      const host = url.hostname.toLowerCase();
      if (host === "music.126.net" || host.endsWith(".music.126.net")) {
        url.protocol = "https:";
        url.searchParams.set("param", "500y500");
        return url.href;
      }
      if (host === "kugou.com" || host.endsWith(".kugou.com") || host === "kgimg.com" || host.endsWith(".kgimg.com")) {
        url.protocol = "https:";
        return url.href;
      }
    }
  } catch { /* Local asset URLs and missing covers keep their existing handling. */ }
  return address;
}
