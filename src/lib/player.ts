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

  constructor() {
    this.audio.volume = this.volume;
    this.audio.addEventListener("ended", () => {
      if (this.loading) return;
      if (this.mode === "one") this.playAt(this.index);
      else this.next();
    });
    this.audio.addEventListener("timeupdate", () => { this.cur = this.audio.currentTime; this.emit(); });
    this.audio.addEventListener("durationchange", () => { this.dur = this.audio.duration || 0; this.emit(); });
    this.audio.addEventListener("play", () => { this.playing = true; this.emit(); });
    this.audio.addEventListener("pause", () => { this.playing = false; this.emit(); });
    this.audio.addEventListener("error", () => {
      if (this.loading) return;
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
    this.loading = false;
    this.emit();
  }

  async playSong(s: Song) {
    this.playbackAttempt++;
    const requestId = this.requests.start();
    const current = () => this.requests.isCurrent(requestId);
    this.audio.pause();
    this.loading = true; this.error = ""; this.lyrics = ""; this.cur = 0; this.dur = 0; this.emit();
    try {
      let url = s.localUrl || "";
      let played = s;
      let notice = "";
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
      this.audio.src = url;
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
        this.error = "播放失败：" + String(error); this.emit();
      }
    } finally {
      if (current()) { this.loading = false; this.emit(); }
    }
  }

  setQueue(q: Song[], i: number) { this.queue = q; this.playAt(i); }
  addToQueue(s: Song) { this.queue = [...this.queue, s]; this.emit(); }
  playAt(i: number) {
    if (i < 0 || i >= this.queue.length) return;
    this.index = i; this.emit();
    this.playSong(this.queue[i]);
  }
  next() { if (this.queue.length) this.playAt((this.index + 1) % this.queue.length); }
  prev() { if (this.queue.length) this.playAt((this.index - 1 + this.queue.length) % this.queue.length); }
  toggle() {
    if (this.loading) { this.cancelPending(); this.audio.pause(); return; }
    if (!this.audio.src) return;
    if (!this.audio.paused) { this.audio.pause(); return; }
    const attempt = ++this.playbackAttempt;
    this.audio.play().catch((error) => {
      if (attempt === this.playbackAttempt) { this.error = "播放失败：" + String(error); this.emit(); }
    });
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
