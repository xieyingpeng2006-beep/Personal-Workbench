/** Keep official artwork crisp without fetching multi-megabyte source photos. */
export function neteaseArtworkUrl(value: string): string {
  const normalized = value.trim();
  const address = normalized.startsWith("//") ? "https:" + normalized : normalized;
  try {
    const url = new URL(address);
    if ((url.protocol === "https:" || url.protocol === "http:") &&
      (url.hostname === "music.126.net" || url.hostname.endsWith(".music.126.net"))) {
      url.protocol = "https:";
      url.searchParams.set("param", "500y500");
      return url.href;
    }
  } catch { /* Local asset URLs and missing covers keep their existing handling. */ }
  return address;
}
