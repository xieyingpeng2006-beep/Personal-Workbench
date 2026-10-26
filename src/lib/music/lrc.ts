/** Empty/interlude markers are not timed lyric rows: retain the preceding line. */
export function parseLrc(lrc: string): { time: number; text: string }[] {
  const out: { time: number; text: string }[] = [];
  const re = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  for (const line of lrc.split("\n")) {
    re.lastIndex = 0;
    const text = line.replace(re, "").trim();
    if (!text || /^[.\s…]+$/.test(text)) continue;
    let m: RegExpExecArray | null, last = 0;
    while ((m = re.exec(line))) {
      if (Number(m[2]) >= 60) continue;
      const time = Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3].padEnd(3, "0")) / 1000 : 0);
      if (time >= last) { out.push({ time, text }); last = time; }
    }
  }
  return out.sort((a, b) => a.time - b.time);
}
/** Sorted lyric timestamps; retain the first line during intro and the last duplicate at a cue. */
export function activeLyricIndex(lines: readonly { time: number }[], time: number): number {
  if (!lines.length) return -1;
  let low = 0, high = lines.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (lines[mid].time <= time) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}
