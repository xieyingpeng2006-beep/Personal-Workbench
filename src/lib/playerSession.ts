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
    queues: { netease: [...session.queues.netease], kugou: [...session.queues.kugou], local: [...session.queues.local] },
    indexes: { ...session.indexes }, source: session.source,
  };
}
export function takeQueueSession() {
  const session = registry[key];
  delete registry[key];
  return session;
}
