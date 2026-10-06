/* 音乐播放引擎（Word APP5 需求3）：全局单例，切页/关闭面板不断播 */
import { RequestScope, RequestCancelled } from "./requests";
import { fromSong, toSong, trackKey } from "./music/bridge";
import { musicContext } from "./music/context";
import { musicService } from "./music/service";
import type { Song } from "./music/types";
export type { Song } from "./music/types";

type Listener = () => void;
const songKey = (song: Song) => trackKey(fromSong(song));

export class PlayerEngine {
  audio = new Audio();
  queue: Song[] = [];
  index = -1;
  playing = false;
  cur = 0;
  dur = 0;
  volume = 0.8;
  mode: "all" | "one" = "all";
  lyrics = "";
  loading = false;
  error = ""; // 播放失败原因（APP8 需求2）
  private requests = new RequestScope();
  private playbackAttempt = 0;
  private ls = new Set<Listener>();
  private pending: { key: string; task: Promise<void> } | null = null;
  private loadedKey: string | null = null;
  private activeSong: Song | null = null;
  private resolvedSong: { key: string; song: Song } | null = null;

  constructor() {
    musicService.onAccountChanged(() => this.invalidateUrls());
    this.audio.volume = this.volume;
    this.audio.addEventListener("ended", () => {
      if (this.loading) return;
      if (this.mode === "one") this.playAt(this.index, true);
      else this.next();
    });
    this.audio.addEventListener("timeupdate", () => { this.cur = this.audio.currentTime; this.emit(); });
    this.audio.addEventListener("durationchange", () => { this.dur = this.audio.duration || 0; this.emit(); });
    this.audio.addEventListener("play", () => { this.playing = true; this.emit(); });
    this.audio.addEventListener("pause", () => { this.playing = false; this.emit(); });
    this.audio.addEventListener("error", () => {
      if (this.loading && !this.loadedKey) return;
      if (this.activeSong) musicService.invalidate(fromSong(this.activeSong));
      this.loadedKey = null;
      this.playing = false;
      if (this.audio.error) this.error = "歌曲无法播放（链接失效或格式不支持）";
      this.emit();
    });
  }

  sub(l: Listener) { this.ls.add(l); return () => { this.ls.delete(l); }; }
  private emit() { this.ls.forEach((l) => l()); }

  get song() { return this.queue[this.index] || null; }
  get displaySong() {
    const song = this.song;
    return song && this.resolvedSong?.key === songKey(song) ? this.resolvedSong.song : song;
  }

  cancelPending() {
    this.playbackAttempt++;
    this.requests.cancel();
    this.pending = null;
    this.loading = false;
    this.emit();
  }

  /** Successful account writes invalidate both cached and in-flight URLs. Current audio keeps playing. */
  invalidateUrls() {
    musicService.invalidateUrls();
    if (this.loading) this.cancelPending();
  }

  playSong(s: Song, restart = false): Promise<void> {
    const key = songKey(s);
    if (this.loading && this.pending?.key === key) return this.pending.task;
    if (!restart && this.loadedKey === key && !this.audio.error && (s.localUrl || musicService.cached(fromSong(s)))) {
      return this.audio.paused ? this.resume() : Promise.resolve();
    }
    const task = this.loadSong(s, key);
    this.pending = { key, task };
    void task.then(() => { if (this.pending?.task === task) this.pending = null; });
    return task;
  }

  private async loadSong(s: Song, key: string) {
    this.playbackAttempt++;
    const requestId = this.requests.start();
    const current = () => this.requests.isCurrent(requestId);
    this.audio.pause();
    this.activeSong = s; this.loadedKey = null; this.resolvedSong = null;
    this.loading = true; this.error = ""; this.lyrics = ""; this.cur = 0; this.dur = 0; this.emit();
    try {
      const ctx = musicContext(this.requests, requestId);
      const { url, resolvedTrack, notice } = await musicService.resolvePlayback(fromSong(s), ctx);
      if (!current()) return;
      this.resolvedSong = { key, song: toSong(resolvedTrack) };
      this.audio.src = url;
      this.loadedKey = key;
      this.error = notice ?? "";
      // Lyrics are independent of autoplay success, but share the operation ID.
      if (musicService.adapter(resolvedTrack.ref.source).capabilities.lyrics !== "unsupported") {
        void musicService.lyrics(resolvedTrack, ctx)
          .then((lyrics) => { if (current()) { this.lyrics = lyrics.lrc; this.emit(); } })
          .catch((error) => { if (current()) { this.error = "歌词加载失败：" + String(error); this.emit(); } });
      }
      await this.audio.play();
    } catch (error) {
      if (current() && !(error instanceof RequestCancelled)) {
        musicService.invalidate(fromSong(s));
        // Autoplay rejection does not invalidate the media already assigned.
        // A subsequent user gesture can resume it without another URL lookup.
        if (this.audio.error) this.loadedKey = null;
        this.error = "播放失败：" + String(error); this.emit();
      }
    } finally {
      if (current()) { this.loading = false; this.emit(); }
    }
  }

  setQueue(q: Song[], i: number) { this.queue = q; this.emit(); return this.playAt(i); }
  addToQueue(s: Song) { this.queue = [...this.queue, s]; this.emit(); }
  playAt(i: number, restart = false): Promise<void> {
    if (i < 0 || i >= this.queue.length) return Promise.resolve();
    if (this.index !== i) { this.index = i; this.emit(); }
    return this.playSong(this.queue[i], restart);
  }
  removeFromQueue(i: number) {
    if (i < 0 || i >= this.queue.length) return;
    const song = this.song;
    this.queue = this.queue.filter((_, index) => index !== i);
    this.index = song ? this.queue.indexOf(song) : -1;
    this.emit();
    if (this.index < 0) {
      if (this.queue.length) void this.playAt(Math.min(i, this.queue.length - 1));
      else { this.cancelPending(); this.audio.pause(); this.audio.src = ""; this.loadedKey = null; this.activeSong = null; this.cur = 0; this.dur = 0; this.lyrics = ""; this.emit(); }
    }
  }
  next() { if (this.queue.length) this.playAt((this.index + 1) % this.queue.length, true); }
  prev() { if (this.queue.length) this.playAt((this.index - 1 + this.queue.length) % this.queue.length, true); }
  private async resume() {
    const attempt = ++this.playbackAttempt;
    try {
      await this.audio.play();
      if (attempt === this.playbackAttempt && this.error.startsWith("播放失败")) {
        this.error = ""; this.emit();
      }
    }
    catch (error) {
      if (attempt === this.playbackAttempt) {
        if (this.activeSong) musicService.invalidate(fromSong(this.activeSong));
        if (this.audio.error) this.loadedKey = null;
        this.error = "播放失败：" + String(error); this.emit();
      }
    }
  }
  toggle() {
    if (this.loading) { this.cancelPending(); this.audio.pause(); return; }
    if (!this.audio.src || !this.loadedKey) return;
    if (!this.audio.paused) { this.playbackAttempt++; this.audio.pause(); return; }
    // Resume the existing media buffer, even if the URL cache has expired.
    void this.resume();
  }
  seek(t: number) { this.audio.currentTime = t; this.cur = t; this.emit(); }
  setVolume(v: number) { this.volume = v; this.audio.volume = v; this.emit(); }
  toggleMode() { this.mode = this.mode === "all" ? "one" : "all"; this.emit(); }
}

export const player = new PlayerEngine();

/** 解析 LRC 歌词为 [{time, text}] */
export function parseLrc(lrc: string): { time: number; text: string }[] {
  const out: { time: number; text: string }[] = [];
  const re = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  for (const line of lrc.split("\n")) {
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    let last = 0;
    const text = line.replace(re, "").trim();
    while ((m = re.exec(line))) {
      const t = parseInt(m[1]) * 60 + parseInt(m[2]) + (m[3] ? parseInt(m[3].padEnd(3, "0")) / 1000 : 0);
      if (t >= last) { out.push({ time: t, text }); last = t; }
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

export const fmtTime = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${r < 10 ? "0" : ""}${r}`;
};
