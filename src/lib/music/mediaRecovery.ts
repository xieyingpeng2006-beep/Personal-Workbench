import { RequestCancelled } from "../requests";

/** A stopped/replaced player must never wait indefinitely for an old media load. */
export function mediaDeadline<T>(task: Promise<T>, signal: AbortSignal, milliseconds = 15_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => finish(new RequestCancelled());
    const timer = setTimeout(() => finish(new Error("音频加载超时")), milliseconds);
    const finish = (error?: unknown, value?: T) => {
      clearTimeout(timer); signal.removeEventListener("abort", abort);
      if (error) reject(error); else resolve(value as T);
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void task.then(value => finish(undefined, value), error => finish(error));
  });
}

export function mediaMetadata(audio: HTMLAudioElement, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      audio.removeEventListener("loadedmetadata", ready);
      audio.removeEventListener("error", failed);
      signal.removeEventListener("abort", aborted);
    };
    const ready = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error("音频地址无法加载")); };
    const aborted = () => { cleanup(); reject(new RequestCancelled()); };
    const timer = setTimeout(failed, 15_000);
    audio.addEventListener("loadedmetadata", ready);
    audio.addEventListener("error", failed);
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) aborted();
    else if (audio.error) failed();
    else if (audio.readyState >= 1) ready();
  });
}
