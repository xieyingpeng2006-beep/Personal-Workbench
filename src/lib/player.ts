/* 音乐播放引擎（Word APP5 需求3）：全局单例，切页/关闭面板不断播 */
import { RequestScope, RequestCancelled } from "./requests";

export interface Song {
  source: string;      // netease / kugou / local
  id: string;
  name: string;
  artist: string;
  album: string;
  pic: string;
  durationMs: number;
  fee?: number;        // 网易云：1=VIP（APP8 显示原因徽标）
  localUrl?: string;   // 本地文件 blob URL
}

type Listener = () => void;
type ResolvedUrl = { url: string; played: Song; notice: string; expiresAt: number };
const URL_CACHE_TTL = 60_000;
const URL_CACHE_LIMIT = 64;
const songKey = (song: Song) => JSON.stringify([song.source, song.id, song.localUrl || ""]);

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
  private urls = new Map<string, ResolvedUrl>();
  private pending: { key: string; task: Promise<void> } | null = null;
  private loadedKey: string | null = null;
  private activeKey: string | null = null;

  constructor() {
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
      if (this.activeKey) this.urls.delete(this.activeKey);
      this.loadedKey = null;
      this.playing = false;
      if (this.audio.error) this.error = "歌曲无法播放（链接失效或格式不支持）";
      this.emit();
    });
  }

  sub(l: Listener) { this.ls.add(l); return () => { this.ls.delete(l); }; }
  private emit() { this.ls.forEach((l) => l()); }

  get song() { return this.queue[this.index] || null; }

  cancelPending() {
    this.playbackAttempt++;
    this.requests.cancel();
    this.pending = null;
    this.loading = false;
    this.emit();
  }

  /** Successful account writes invalidate both cached and in-flight URLs. Current audio keeps playing. */
  invalidateUrls() {
    this.urls.clear();
    if (this.loading) this.cancelPending();
  }

  private cached(key: string) {
    const value = this.urls.get(key);
    if (value && value.expiresAt > Date.now()) return value;
    this.urls.delete(key);
    return undefined;
  }

  playSong(s: Song, restart = false): Promise<void> {
    const key = songKey(s);
    if (this.loading && this.pending?.key === key) return this.pending.task;
    if (!restart && this.loadedKey === key && !this.audio.error && (s.localUrl || this.cached(key))) {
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
    this.activeKey = key; this.loadedKey = null;
    this.loading = true; this.error = ""; this.lyrics = ""; this.cur = 0; this.dur = 0; this.emit();
    try {
      const cached = this.cached(key);
      let url = s.localUrl || cached?.url || "";
      let played = cached?.played || s;
      let notice = cached?.notice || "";
      if (!url) {
        try {
          url = await this.requests.invoke<string>(requestId, "music_play_url", { source: s.source, id: s.id });
        } catch (error) {
          if (!current() || error instanceof RequestCancelled || s.source !== "kugou") throw error;
          const alt = await this.requests.invoke<Song[]>(requestId, "music_search", { source: "netease", keyword: `${s.name} ${s.artist}`.trim() });
          const hit = alt.find((x) => x.name === s.name) || alt.find((x) => s.name.includes(x.name) || x.name.includes(s.name)) || alt[0];
          if (!hit) throw error;
          url = await this.requests.invoke<string>(requestId, "music_play_url", { source: "netease", id: hit.id });
          played = { ...hit, name: s.name, artist: `${s.artist}（酷狗→网易云）` };
          notice = "酷狗直链不可用，已自动切换网易云播放";
        }
      }
      if (!current()) return;
      if (!url) throw new Error("音源未返回播放地址");
      if (!s.localUrl && !cached) {
        if (this.urls.size >= URL_CACHE_LIMIT) this.urls.delete(this.urls.keys().next().value!);
        this.urls.set(key, { url, played, notice, expiresAt: Date.now() + URL_CACHE_TTL });
      }
      this.audio.src = url;
      this.loadedKey = key;
      this.error = notice;
      // Lyrics are independent of autoplay success, but share the operation ID.
      if (played.source !== "local") {
        void this.requests.invoke<string>(requestId, "music_lyric", { source: played.source, id: played.id })
          .then((lyrics) => { if (current()) { this.lyrics = lyrics; this.emit(); } })
          .catch((error) => { if (current()) { this.error = "歌词加载失败：" + String(error); this.emit(); } });
      }
      await this.audio.play();
    } catch (error) {
      if (current() && !(error instanceof RequestCancelled)) {
        this.urls.delete(key);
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
      else { this.cancelPending(); this.audio.pause(); this.audio.src = ""; this.loadedKey = null; this.activeKey = null; this.cur = 0; this.dur = 0; this.lyrics = ""; this.emit(); }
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
        if (this.activeKey) this.urls.delete(this.activeKey);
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
