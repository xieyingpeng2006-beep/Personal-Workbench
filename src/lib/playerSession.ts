import type { Song, SourceId } from "./music/types";

export type QueueSource = SourceId | "mixed";

interface QueueSession {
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
    queues: { netease: [...session.queues.netease], kugou: [...(session.queues.kugou ?? [])], qqmusic: [...(session.queues.qqmusic ?? [])], local: [...session.queues.local], mixed: [...(session.queues.mixed ?? [])] },
    indexes: { ...session.indexes }, source: session.source,
  };
}
export function takeQueueSession() {
  const session = registry[key];
  delete registry[key];
  // Ignore retired source queues during a live upgrade.
  return session ? { queues: { netease: session.queues.netease ?? [], kugou: session.queues.kugou ?? [], qqmusic: session.queues.qqmusic ?? [], local: session.queues.local ?? [], mixed: session.queues.mixed ?? [] },
    indexes: { netease: session.indexes.netease ?? -1, kugou: session.indexes.kugou ?? -1, qqmusic: session.indexes.qqmusic ?? -1, local: session.indexes.local ?? -1, mixed: session.indexes.mixed ?? -1 },
    source: session.source === "mixed" ? "mixed" as const : session.source === "netease" ? "netease" as const : session.source === "kugou" ? "kugou" as const : session.source === "qqmusic" ? "qqmusic" as const : "local" as const } : undefined;
}
