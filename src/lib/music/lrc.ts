const offsetTag = /\[offset\s*:\s*([+-]?\d+)\s*\]/gi;
const eastAsianLyric = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const latinLyric = /\p{Script=Latin}/u;

/** Some LRC sources put a translation directly after the original on one cue. */
export function lyricTextParts(text: string): { primary: string; translation?: string } {
  const eastAsian = eastAsianLyric.exec(text), latin = latinLyric.exec(text);
  if (!eastAsian || !latin) return { primary: text };
  const latinFirst = latin.index < eastAsian.index;
  const switchAt = (latinFirst ? eastAsian : latin).index;
  // Keep the opening quote/bracket with its phrase, and leave inline code-switching alone.
  const whitespace = /\s+[("“‘（【「『《]*$/u.exec(text.slice(0, switchAt));
  if (!whitespace) return { primary: text };
  const primary = text.slice(0, whitespace.index).trimEnd();
  const translation = text.slice(whitespace.index).trimStart();
  const eastAsianText = latinFirst ? translation : primary;
  const latinText = latinFirst ? primary : translation;
  const wideLetters = [...eastAsianText].filter(char => eastAsianLyric.test(char)).length;
  const embeddedLatin = [...eastAsianText].filter(char => latinLyric.test(char)).length;
  const latinWords = latinText.match(/\p{Script=Latin}{2,}/gu)?.length ?? 0;
  return wideLetters >= 4 && embeddedLatin <= Math.floor(wideLetters / 3) && latinWords >= 3 && !eastAsianLyric.test(latinText)
    ? { primary, translation } : { primary: text };
}

/** Empty/interlude markers are not timed lyric rows: retain the preceding line. */
export function parseLrc(lrc: string, adjustmentMs = 0): { time: number; text: string }[] {
  const out: { time: number; text: string }[] = [];
  const timeTag = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  let fileOffset = 0;
  const body = lrc.replace(offsetTag, (_, value: string) => {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) fileOffset = parsed;
    return "";
  });
  for (const line of body.split(/\r?\n/)) {
    const text = line.replace(timeTag, "").replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "").trim();
    if (!text || /^[.\s…]+$/.test(text)) continue;
    const times = new Set<number>();
    for (const [, minute, second, fraction = ""] of line.matchAll(timeTag)) {
      if (Number(second) >= 60) continue;
      times.add((Number(minute) * 60 + Number(second)) * 1000 + Number(fraction.padEnd(3, "0")));
    }
    for (const time of times) out.push({ time, text });
  }
  // Positive LRC offsets advance cues. User adjustments are signed delays.
  return out.sort((a, b) => a.time - b.time).map(({ time, text }) => ({
    time: Math.max(0, time - fileOffset + adjustmentMs) / 1000,
    text,
  }));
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
