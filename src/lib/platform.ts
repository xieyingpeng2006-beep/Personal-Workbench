export function isMacOS() {
  return typeof navigator !== "undefined" && /Macintosh|MacIntel/.test(navigator.userAgent);
}
