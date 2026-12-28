import type { Song, SourceId } from "./music/types";

export type QueueSource = SourceId | "mixed" | "temporary";

export interface QueueSession {
  queues: Record<QueueSource, Song[]>;
  indexes: Record<QueueSource, number>;
  source: QueueSource;
}
const key = Symbol.for("personal-workbench.player-queue-session");
const registry = globalThis as typeof globalThis & { [key]?: QueueSession };

// Only pure queue data crosses HMR. No Audio, listeners, timers, requests or
// playback intent survive, and nothing is written to persistent storage.
export function saveQueueSession(session: QueueSession) {
  registry[key] = {
    queues: { temporary: session.queues.temporary ?? [], netease: [...session.queues.netease], kugou: [...(session.queues.kugou ?? [])], qqmusic: [...(session.queues.qqmusic ?? [])], local: [...session.queues.local], mixed: [...(session.queues.mixed ?? [])] },
    indexes: { ...session.indexes }, source: session.source,
  };
}
export function takeQueueSession() {
  const session = registry[key];
  delete registry[key];
  // Ignore retired source queues during a live upgrade.
  return session ? { queues: { temporary: session.queues.temporary ?? [], netease: session.queues.netease ?? [], kugou: session.queues.kugou ?? [], qqmusic: session.queues.qqmusic ?? [], local: session.queues.local ?? [], mixed: session.queues.mixed ?? [] },
    indexes: { temporary: session.indexes.temporary ?? -1, netease: session.indexes.netease ?? -1, kugou: session.indexes.kugou ?? -1, qqmusic: session.indexes.qqmusic ?? -1, local: session.indexes.local ?? -1, mixed: session.indexes.mixed ?? -1 },
    source: session.source === "temporary" ? "temporary" as const : session.source === "mixed" ? "mixed" as const : session.source === "netease" ? "netease" as const : session.source === "kugou" ? "kugou" as const : session.source === "qqmusic" ? "qqmusic" as const : "local" as const } : undefined;
}

const snapshotKey = "wb_music_resume_v1";
const sources = ["local", "netease", "kugou", "qqmusic", "mixed", "temporary"] as const;
type ResumeState = QueueSession & { mode: "one" | "all" | "shuffle"; position: number };

// Only metadata and stable track IDs may survive a restart. Never persist a
// blob, a signed URL, an account credential, a cover URL or the play intent.
function durableSong(song: Song): Song | null {
  if (!song || typeof song !== "object" || song.localUrl || !["local","netease","kugou","qqmusic"].includes(song.source)
    || ![song.id,song.name,song.artist,song.album].every(v => typeof v === "string")
    || !song.id.trim() || song.id.includes("://")) return null;
  const { source, id, name, artist, album, durationMs, fee } = song;
  const duration = Number(durationMs), price = Number(fee);
  return { source, id, name, artist, album, durationMs: Number.isFinite(duration) && duration > 0 ? duration : 0,
    fee: Number.isFinite(price) && price > 0 ? price : undefined, pic: "" };
}

function cleanSession(session: ResumeState, skip: (song: Song) => boolean): ResumeState {
  const queues = {} as QueueSession["queues"], indexes = {} as QueueSession["indexes"];
  const source = session?.source;
  if (!sources.includes(source)) throw Error("未知队列");
  let position = Number.isFinite(session.position) ? Math.max(0, session.position) : 0;
  const rawQueues = session.queues && typeof session.queues === "object" ? session.queues : undefined;
  const rawIndexes = session.indexes && typeof session.indexes === "object" ? session.indexes : undefined;
  for (const key of sources) {
    const songs: Song[] = [];
    let selected = -1, fallback = 0;
    const rawCurrent = rawIndexes?.[key];
    const current = typeof rawCurrent === "number" && Number.isFinite(rawCurrent) ? Math.trunc(rawCurrent) : -1;
    const rawQueue = rawQueues?.[key];
    const list = Array.isArray(rawQueue) ? rawQueue : [];
    for (const [index, song] of list.entries()) {
      const clean = durableSong(song);
      if (!clean || skip(song) || (key !== "mixed" && key !== "temporary" && clean.source !== key)) continue;
      if (index < current) fallback++;
      if (index === current) selected = songs.length;
      songs.push(clean);
    }
    if (key === source && selected < 0) position = 0;
    queues[key] = songs;
    indexes[key] = selected >= 0 ? selected
      : songs.length ? (key === source && current < 0 ? 0 : current >= 0 ? Math.min(fallback, songs.length - 1) : -1) : -1;
  }
  const mode = session.mode === "shuffle" || session.mode === "one" ? session.mode : "all";
  return { queues, indexes, source, position, mode };
}

export function readResumeState() {
  try {
    const raw = localStorage.getItem(snapshotKey);
    return raw ? cleanSession(JSON.parse(raw), () => false) : null;
  } catch { return null; }
}

export function writeResumeState(state: ResumeState | null, skip: (song: Song) => boolean) {
  if (state) localStorage.setItem(snapshotKey, JSON.stringify(cleanSession(state, skip)));
  else localStorage.removeItem(snapshotKey);
}
