import type { Song, SourceId } from "./music/types";

interface QueueSession {
  queues: Record<SourceId, Song[]>;
  indexes: Record<SourceId, number>;
  source: SourceId;
}
const key = Symbol.for("personal-workbench.player-queue-session");
const registry = globalThis as typeof globalThis & { [key]?: QueueSession };

// Only pure queue data crosses HMR. No Audio, listeners, timers, requests or
// playback intent survive, and nothing is written to persistent storage.
export function saveQueueSession(session: QueueSession) {
  registry[key] = {
    queues: { netease: [...session.queues.netease], kugou: [...session.queues.kugou], qqmusic: [...session.queues.qqmusic], local: [...session.queues.local], lx: [...(session.queues.lx ?? [])] },
    indexes: { ...session.indexes }, source: session.source,
  };
}
export function takeQueueSession() {
  const session = registry[key];
  delete registry[key];
  // A live upgrade can consume a snapshot created before QQ was introduced.
  return session ? { ...session, queues: { ...session.queues, qqmusic: session.queues.qqmusic ?? [], lx: session.queues.lx ?? [] },
    indexes: { ...session.indexes, qqmusic: session.indexes.qqmusic ?? -1, lx: session.indexes.lx ?? -1 } } : undefined;
}
