import { NETEASE_UNAVAILABLE_MESSAGE, playbackErrorMessage } from "./music/errors";
import { mediaDeadline, mediaMetadata } from "./music/mediaRecovery";
/* 音乐播放引擎（Word APP5 需求3）：全局单例，切页/关闭面板不断播 */
import { RequestScope, RequestCancelled } from "./requests";
import { fromSong, sourceId, toSong, trackKey } from "./music/bridge";
import { musicContext, musicInvoke } from "./music/context";
import { listLibrary } from "./music/library";
import { musicService } from "./music/service";
import type { Song, SourceId, Track } from "./music/types";
import { replacePlayerOwner, releasePlayerOwner } from "./playerOwner";
import { readResumeState, writeResumeState, saveQueueSession, takeQueueSession, type QueueSource } from "./playerSession";
import { recordTrackPlay } from "./music/favorites";
export type { Song } from "./music/types";

type Listener = () => void;
const songKey = (song: Song) => trackKey(fromSong(song));
/** 队列身份比较：同一首歌可能因元数据/封面刷新而被替换成新对象。 */
const sameQueueEntries = (a: Song[], b: Song[]) =>
  a.length === b.length && a.every((song, index) => song.source === b[index].source && song.id === b[index].id);
export class PlayerEngine {
  audio = new Audio();
  private queues: Record<QueueSource, Song[]> = { temporary: [], netease: [], kugou: [], qqmusic: [], local: [], mixed: [] };
  private indexes: Record<QueueSource, number> = { temporary: -1, netease: -1, kugou: -1, qqmusic: -1, local: -1, mixed: -1 };
  private activeQueue: QueueSource = "netease";
  /** 最近一次由歌单起播时的队列快照，用于把歌单后续的增删/重排安全地同步到 active 队列。 */
  private playlistSnapshot: { source: QueueSource; songs: Song[]; playlistId?: string } | null = null;
  get queue() { return this.queues[this.activeQueue]; }
  set queue(songs: Song[]) {
    if (!songs.length) { this.queues[this.activeQueue] = []; this.entryIds[this.activeQueue] = []; return; }
    const groups = new Map<SourceId, Song[]>();
    for (const song of songs) {
      const source = fromSong(song).ref.source;
      const group = groups.get(source) ?? [];
      group.push(song); groups.set(source, group);
    }
    for (const [source, group] of groups) { this.queues[source] = group; this.entryIds[source] = this.newEntryIds(group); }
    this.activeQueue = fromSong(songs[0]).ref.source;
  }
  get index() { return this.indexes[this.activeQueue]; }
  set index(index: number) { this.indexes[this.activeQueue] = index; }
  get queueSource(): SourceId { return this.activeQueue === "mixed" || this.activeQueue === "temporary" ? sourceId(this.song?.source ?? this.queue[0]?.source ?? "local") : this.activeQueue; }
  get mixedQueue() { return this.activeQueue === "mixed" || this.activeQueue === "temporary"; }
  get activeSource() { return this.activeQueue; }
  private mixedTarget(source: QueueSource): QueueSource {
    return source === "temporary" || (source !== "mixed" && this.queues.mixed.length > 0) ? "temporary" : "mixed";
  }
  private previousMix?: { songs: Song[]; index: number };
  get previousMixSize() { return this.previousMix?.songs.length ?? 0; }
  private preserveMix(target: QueueSource, base: QueueSource) {
    if (target !== "temporary" || base === target || !this.queues.temporary.length) return;
    this.previousMix = { songs: this.queues.temporary, index: this.indexes.temporary };
  }
  restorePreviousMix() {
    const saved = this.previousMix;
    if (!saved?.songs.length || this.disposed) return;
    this.previousMix = { songs: this.queues.temporary, index: this.indexes.temporary };
    this.queues.temporary = saved.songs;
    this.entryIds.temporary = this.newEntryIds(saved.songs);
    this.indexes.temporary = saved.index;
    if (this.requestedNext?.source === "temporary") this.requestedNext = null;
    if (this.activeQueue === "temporary") {
      this.cancelPending();
      this.history = [];
      this.selectAfterRemoval(Math.max(0, saved.index));
    } else this.emit();
  }
  /**
   * 预约下一首指向队列条目的稳定 id（不是 Song 对象引用）：同曲重复时只保留
   * 被预约的那一条，元数据刷新、重新映射、重排和插播都不会让它丢失。
   */
  private requestedNext: { source: QueueSource; id: string } | null = null;
  /** 与每个队列逐项对齐的条目 id；所有队列替换/重排/插删都必须同步维护。 */
  private entryIds: Record<QueueSource, string[]> = { temporary: [], netease: [], kugou: [], qqmusic: [], local: [], mixed: [] };
  private entrySeq = 0;
  private history: Song[] = [];
  private autoRun: { failed: Set<string>; reasons: string[] } | null = null;
  skipNotice = "";
  remember = false;
  private savedPosition: { key: string; time: number } | null = null;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private persist = () => {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    try {
      writeResumeState(this.remember ? { queues: this.queues, indexes: this.indexes, source: this.activeQueue,
        mode: this.mode, position: this.cur } : null, song => this.isOneShot(song));
    } catch {
      this.error = this.remember ? "播放现场保存失败，请检查本机存储空间" : "无法清除本机播放现场";
      this.remember = !!readResumeState();
      this.ls.forEach(l => l());
    }
  };
  setRemember(enabled: boolean) {
    this.remember = enabled;
    window.removeEventListener("pagehide", this.persist);
    if (enabled) window.addEventListener("pagehide", this.persist);
    this.persist();
    this.emit();
  }
  queueFor(source: QueueSource) { return this.queues[source]; }
  playingIndexFor(source: QueueSource) { return source === this.activeQueue ? this.index : -1; }
  playing = false;
  cur = 0;
  bufferedRatio = 0;
  private oneShotSongs = new WeakSet<Song>();
  isOneShot(song: Song | undefined): boolean { return !!song && this.oneShotSongs.has(song); }
  get lyricTime() {
    if (this.loadedKey && !this.loading && !this.recovery && this.audio.readyState >= 1) return this.audio.currentTime;
    return this.cur;
  }
  dur = 0;
  volume = 0.8;
  mode: "all" | "one" | "shuffle" = "all";
  lyrics = "";
  lyricsLoading = false;
  lyricNotice = "";
  coverUrl = "";
  coverError = "";
  loading = false;
  error = ""; // 播放失败原因（APP8 需求2）
  localFailures: Readonly<Record<string, string>> = {};
  private localFailure(id: string, message?: string) {
    const next = { ...this.localFailures };
    if (message) next[id] = message; else delete next[id];
    this.localFailures = next;
  }
  private requests = new RequestScope();
  private lyricRequests = new RequestScope();
  private coverRequests = new RequestScope();
  private playbackAttempt = 0;
  private ls = new Set<Listener>();
  private pending: { key: string; task: Promise<void> } | null = null;
  private loadedKey: string | null = null;
  private releaseMedia: (() => void) | undefined;
  private suspendMedia: (() => Promise<void>) | undefined;
  private mediaStop: Promise<void> | null = null;
  private loadedLyricTrack: Track | null = null;
  private activeSong: Song | null = null;
  private resolvedSong: { key: string; song: Song } | null = null;
  private localMetadata = new Map<string, Pick<Song, "name" | "artist" | "album">>();
  private disposed = false;
  private mediaGeneration = 0;
  private playIntent = false;
  private canAdvance = false;
  private recovery: { position: number; task?: Promise<void> } | null = null;
  private recoveryAttempts = 0;
  private stallTimer: ReturnType<typeof setTimeout> | undefined;
  private unbindMedia: (() => void) | null = null;
  private checkNaturalEnd: (() => void) | null = null;
  private unsubscribeAccount: () => void;

  private constructor() {
    const resume = readResumeState();
    const session = takeQueueSession() ?? resume;
    this.remember = !!resume;
    if (resume) {
      this.mode = resume.mode;
      window.addEventListener("pagehide", this.persist);
    }
    if (session) {
      this.queues = session.queues; this.indexes = session.indexes;
      this.activeQueue = session.source;
      for (const key of ["temporary", "netease", "kugou", "qqmusic", "local", "mixed"] as const) {
        this.entryIds[key] = this.newEntryIds(this.queues[key]);
      }
      if (resume && session === resume) void this.verifyResume();
      if (resume && session === resume && this.song && resume.position > 0) {
        this.cur = resume.position;
        this.savedPosition = { key: songKey(this.song), time: this.cur };
      }
    }
    this.unsubscribeAccount = musicService.onAccountChanged(source => this.invalidateUrls(source));
    this.audio.volume = this.volume;
  }
  private async verifyResume() {
    const ids = new Set(Object.values(this.queues).flat().filter(s => s.source === "local").map(s => s.id));
    if (!ids.size) return;
    try {
      const { tracks } = await listLibrary([...ids]);
      if (this.disposed || this.activeSong || this.loading) return;
      // 用户可能在核验期间编辑过队列：以核验完成后仍在队列里的本地条目为准，
      // 只移除本次核验过且确实不可用的条目，不回滚用户的增删/重排。
      const available = new Set(tracks.filter(t => t.availability === "available").map(t => t.id));
      const queued = new Set(Object.values(this.queues).flat().filter(s => s.source === "local").map(s => s.id));
      const missing = [...ids].filter(id => queued.has(id) && !available.has(id));
      if (missing.length) {
        this.removeLocalTracks(missing);
        this.skipNotice = "已跳过失效的本地曲目 " + missing.length + " 首";
        this.emit();
      }
    } catch {
      if (!this.disposed && !this.activeSong) { this.skipNotice = "曲库暂时无法核验，已保留原队列"; this.emit(); }
    }
  }
  static create() { return replacePlayerOwner(() => new PlayerEngine()); }

  prepareReplacement() {
    if (!this.disposed) saveQueueSession({ queues: this.queues, indexes: this.indexes, source: this.activeQueue });
  }

  private syncPlaying() { this.playing = !this.disposed && !this.audio.paused && !this.audio.ended; }

  private audioDiagnostic(event: string) {
    if (!import.meta.env.DEV) return;
    const audio = this.audio;
    let address = 'empty';
    try {
      const url = new URL(audio.currentSrc || audio.src);
      address = url.hostname === '127.0.0.1' ? `${url.origin}/media/[session]` : url.protocol;
    } catch { /* No URL has reached Audio yet. */ }
    const code = audio.error?.code ?? 0;
    const detail = {event,source:this.activeSong?.source??null,address,code,
      reason:['none','aborted','network','decode','unsupported_source'][code]??'unknown',
      message:audio.error?.message?.replace(/https?:\/\/\S+/g,'[url]').slice(0,256)??'',
      readyState:audio.readyState,networkState:audio.networkState,paused:audio.paused,currentTime:audio.currentTime};
    if (event === 'error' || event === 'resolve_or_play_rejected') console.error('[audio]',detail);
    else console.debug('[audio]',detail);
  }

  private bindMedia(key: string) {
    const generation = this.mediaGeneration;
    const audio = this.audio, source = audio.src;
    const current = () => !this.disposed && generation === this.mediaGeneration && this.loadedKey === key
      && audio.src === source && (!audio.currentSrc || audio.currentSrc === source);
    const handlers: Record<string, EventListener> = {
      ended: () => {
        if (!current() || !audio.ended || !this.playIntent || !this.canAdvance || this.loading
          || !this.song || songKey(this.song) !== key) return;
        this.canAdvance = false;
        this.syncPlaying();
        const upcoming = this.queue.length ? this.queue[(this.index + 1) % this.queue.length] : undefined;
        const reserved = this.reservedIndex(this.activeQueue);
        const reservationPending = reserved >= 0 && reserved !== this.index;
        if (this.mode === "one" && !this.isOneShot(this.song) && !this.isOneShot(upcoming)
          && !reservationPending) void this.playAt(this.index, true);
        else this.advance(true);
      },
      timeupdate: () => { if (current() && !this.recovery) { this.cur = audio.currentTime; this.syncBuffered(); this.syncPlaying(); this.emit(); } },
      durationchange: () => { if (current()) { this.dur = Number.isFinite(audio.duration) ? audio.duration : 0; this.syncBuffered(); this.audioDiagnostic('durationchange');this.emit(); } },
      play: () => {
        if (!current()) return;
        // A delayed play event cannot undo a user's explicit pause.
        if (!this.playIntent) { audio.pause(); this.syncPlaying(); this.emit(); return; }
        if (this.activeSong?.source === "local") this.localFailure(this.activeSong.id);
        this.syncPlaying(); this.canAdvance = this.playing; this.emit();
      },
      pause: () => {
        if (!current() || !audio.paused) return;
        // Browsers may dispatch pause before a natural ended event.
        if (!audio.ended && !audio.error && !this.recovery) { this.clearStall(); this.playIntent = false; this.canAdvance = false; }
        this.syncPlaying(); this.emit();
      },
      error: () => {
        if (!current() || !audio.error) return;
        this.audioDiagnostic('error');
        if (this.recovery) return;
        if (["netease", "kugou", "qqmusic"].includes(this.activeSong?.source ?? "") && [2, 4].includes(audio.error.code)) {
          void this.recoverMedia(); return;
        }
        if (this.activeSong) musicService.invalidate(fromSong(this.activeSong));
        if (this.activeSong?.source === "local") this.localFailure(this.activeSong.id, "损坏/无法播放");
        const skip = this.autoRun;
        this.stopMedia();
        this.requests.cancel();
        this.loading = false;
        this.error = "歌曲无法播放（链接失效或格式不支持）";
        if (skip) this.skipFailed(skip);
        this.emit();
      },
      stalled: () => { if (current()) this.watchStall(); },
      waiting: () => { if (current()) this.watchStall(); },
    };
    this.checkNaturalEnd = () => handlers.ended(new Event("ended"));
    Object.entries(handlers).forEach(([event, handler]) => audio.addEventListener(event, handler));
    this.unbindMedia = () => Object.entries(handlers).forEach(([event, handler]) => audio.removeEventListener(event, handler));
  }

  private clearStall() { clearTimeout(this.stallTimer); this.stallTimer = undefined; }

  private syncBuffered() {
    const audio = this.audio;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : this.dur;
    if (!dur || !audio.buffered || audio.buffered.length === 0) {
      this.bufferedRatio = 0;
      return;
    }
    let maxEnd = 0;
    for (let i = 0; i < audio.buffered.length; i++) {
      const end = audio.buffered.end(i);
      if (Number.isFinite(end) && end > maxEnd) maxEnd = end;
    }
    this.bufferedRatio = Math.max(0, Math.min(1, maxEnd / dur));
  }

  private watchStall() {
    if (this.stallTimer || this.recovery || !this.playIntent || !["netease", "kugou", "qqmusic"].includes(this.activeSong?.source ?? "")) return;
    const generation = this.mediaGeneration, position = this.audio.currentTime;
    this.stallTimer = setTimeout(() => {
      this.stallTimer = undefined;
      if (this.disposed || generation !== this.mediaGeneration || !this.playIntent || this.audio.ended || this.audio.paused) return;
      // stalled also fires when a healthy player already has enough buffered data.
      if (Math.abs(this.audio.currentTime - position) > .1) return;
      this.audioDiagnostic("stalled_timeout");
      void this.recoverMedia();
    }, 8_000);
  }

  private recoverMedia(): Promise<void> {
    if (this.recovery) return this.recovery.task ?? Promise.resolve();
    if (this.disposed || !["netease", "kugou", "qqmusic"].includes(this.activeSong?.source ?? "") || !this.loadedKey) return Promise.resolve();
    const state = { position: Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : this.cur, task: undefined as Promise<void> | undefined };
    this.recovery = state;
    state.task = this.restoreMedia(state);
    return state.task;
  }

  private async restoreMedia(state: { position: number }) {
    const song = this.activeSong!, key = this.loadedKey!, track = fromSong(song);
    this.clearStall();
    const generation = ++this.mediaGeneration;
    this.playbackAttempt++;
    const requestId = this.requests.start(), ctx = musicContext(this.requests, requestId);
    const current = () => !this.disposed && generation === this.mediaGeneration && this.requests.isCurrent(requestId);
    // Keep artwork, lyrics, queue and the same Audio. Only replace the failed media lease.
    this.lyricRequests.cancel(); this.lyricsLoading = false;
    this.loading = true; this.canAdvance = false; this.cur = state.position;
    this.error = ""; this.emit();
    let failure: unknown = new Error("音频连接多次中断，请稍后重试");
    try {
      while (current() && this.recoveryAttempts < 2) {
        this.recoveryAttempts++;
        this.unbindMedia?.(); this.unbindMedia = null;
        this.audio.pause(); this.audio.removeAttribute("src"); this.audio.load();
        this.releaseMedia?.(); this.releaseMedia = undefined; this.suspendMedia = undefined;
        this.syncPlaying();
        try {
          const resource = await musicService.refreshPlayback(track, ctx);
          if (!current()) { resource.release?.(); return; }
          this.releaseMedia = resource.release; this.suspendMedia = resource.suspend;
          this.audio.src = resource.url; this.bindMedia(key);
          this.audio.load();
          await mediaMetadata(this.audio, ctx.signal);
          if (!current()) return;
          // A preview shorter than the resume point cannot silently restart at zero.
          if (Number.isFinite(this.audio.duration) && state.position >= this.audio.duration && state.position > 0) {
            throw new Error("当前音频短于续播位置，请前往官方客户端确认完整播放权限");
          }
          this.audio.currentTime = state.position;
          if (this.playIntent) await mediaDeadline(this.audio.play(), ctx.signal);
          if (this.disposed) { this.audio.pause(); return; }
          if (!current()) return;
          if (!this.playIntent) this.audio.pause();
          this.syncPlaying(); this.canAdvance = this.playIntent && this.playing;
          this.audioDiagnostic("recovered");
          return;
        } catch (error) {
          if (!current() || error instanceof RequestCancelled) return;
          if (error instanceof DOMException && error.name === "NotAllowedError") {
            this.playIntent = false; this.error = "请点击播放继续收听"; return;
          }
          failure = error;
          // Authorization/rights failures are not expired CDN links.
          if (!(error instanceof Error) || ("kind" in error && !["network", "timeout"].includes(String(error.kind)))) break;
        }
      }
      if (current()) {
        musicService.invalidate(track);
        this.playIntent = false; this.canAdvance = false;
        this.audio.pause(); this.syncPlaying();
        this.error = playbackErrorMessage(failure, track.ref.source); this.emit();
        if (this.autoRun) this.skipFailed(this.autoRun);
      }
    } finally {
      if (current()) { this.recovery = null; this.loading = false; this.syncPlaying(); this.emit(); }
    }
  }

  private stopMedia() {
    this.clearStall(); this.recovery = null; this.recoveryAttempts = 0;
    this.coverRequests.cancel(); this.coverUrl = ""; this.coverError = "";
    this.lyricRequests.cancel();
    this.lyricsLoading = false;
    this.lyricNotice = "";
    this.mediaGeneration++;
    this.playbackAttempt++;
    this.playIntent = false; this.canAdvance = false;
    this.unbindMedia?.(); this.unbindMedia = null;
    this.checkNaturalEnd = null;
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    if (this.disposed) {
      this.releaseMedia?.();
      if (this.activeSong && this.releaseMedia) musicService.invalidate(fromSong(this.activeSong));
    } else if (this.suspendMedia) {
      const suspend = this.suspendMedia;
      const stop = this.mediaStop ? this.mediaStop.then(suspend) : suspend();
      this.mediaStop = stop;
      void stop.then(() => { if (this.mediaStop === stop) this.mediaStop = null; });
    }
    this.releaseMedia = undefined; this.suspendMedia = undefined;
    this.loadedKey = null;
    this.loadedLyricTrack = null;
    this.syncPlaying();
  }

  dispose() {
    if (this.disposed) return;
    if (this.remember) this.persist();
    if (typeof window !== "undefined") window.removeEventListener("pagehide", this.persist);
    this.disposed = true;
    this.requests.cancel();
    this.pending = null; this.loading = false;
    this.stopMedia();
    this.unsubscribeAccount();
    this.activeSong = null; this.resolvedSong = null;
    this.localMetadata.clear();
    this.cur = 0; this.dur = 0; this.lyrics = "";
    this.emit(); this.ls.clear();
  }

  sub(l: Listener) { if (!this.disposed) this.ls.add(l); return () => { this.ls.delete(l); }; }
  private emit() {
    if (this.remember && !this.disposed && !this.saveTimer) this.saveTimer = setTimeout(this.persist, 5000);
    this.ls.forEach((l) => l());
  }

  get song() { return this.queue[this.index] || null; }
  get displaySong() {
    const song = this.song;
    return song && this.resolvedSong?.key === songKey(song) ? this.resolvedSong.song : song;
  }

  cancelPending() {
    this.autoRun = null;
    this.playbackAttempt++;
    this.requests.cancel();
    this.pending = null;
    this.stopMedia();
    this.loading = false;
    this.emit();
  }

  /** Successful account writes invalidate both cached and in-flight URLs. Current audio keeps playing. */
  invalidateUrls(source?: SourceId) {
    if (this.disposed) return;
    musicService.invalidateUrls(source);
    if (this.loading && (!source || this.activeSong?.source === source)) this.cancelPending();
  }

  playSong(s: Song, restart = false): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const key = songKey(s);
    if (!restart && this.recovery && this.loadedKey === key) return this.recovery.task ?? Promise.resolve();
    if (this.loading && this.pending?.key === key) return this.pending.task;
    if (!restart && this.loadedKey === key && !this.audio.error && (s.source === "local" || musicService.cached(fromSong(s)))) {
      return this.audio.paused ? this.resume() : Promise.resolve();
    }
    const task = this.loadSong(s, key);
    this.pending = { key, task };
    void task.then(() => { if (this.pending?.task === task) this.pending = null; });
    return task;
  }

  private async loadLyrics(track: Track, force = false) {
    const key = this.loadedKey, generation = this.mediaGeneration;
    if (!key || musicService.adapter(track.ref.source).capabilities.lyrics === "unsupported") return;
    this.loadedLyricTrack = track;
    const requestId = this.lyricRequests.start();
    const current = () => !this.disposed && generation === this.mediaGeneration
      && this.loadedKey === key && this.lyricRequests.isCurrent(requestId);
    this.lyricsLoading = true; this.emit();
    try {
      const lyrics = await musicService.lyrics(track, musicContext(this.lyricRequests, requestId), { force,
        target: this.activeSong ? fromSong(this.activeSong) : track });
      if (current()) {
        if (!lyrics.notice || lyrics.status === "available") this.lyrics = lyrics.lrc;
        this.lyricNotice = lyrics.notice ?? "";
        if (this.error.startsWith("歌词加载失败：")) this.error = "";
        this.emit();
      }
    } catch (error) {
      if (current() && !(error instanceof RequestCancelled)) {
        this.error = "歌词加载失败：" + String(error); this.emit();
      }
    } finally {
      if (current()) { this.lyricsLoading = false; this.emit(); }
    }
  }

  async refreshLocalLyrics(force = false) {
    if (this.disposed || this.activeSong?.source !== "local" || !this.loadedKey || this.activeSong.localUrl) return;
    // Independent scope: refreshing lyrics never cancels/restarts the media
    // request, clears the old display, seeks, or changes the user's play intent.
    await this.loadLyrics(fromSong(this.activeSong), force);
  }

  async refreshLyrics(force = false) {
    if (this.disposed || !this.loadedKey || !this.activeSong || this.activeSong.localUrl) return;
    const track = this.activeSong.source === "local" ? fromSong(this.activeSong) : this.loadedLyricTrack ?? fromSong(this.activeSong);
    await this.loadLyrics(track, force);
  }

  private withLocalMetadata(song: Song): Song {
    const metadata = song.source === "local" && !song.localUrl ? this.localMetadata.get(song.id) : undefined;
    return metadata ? { ...song, ...metadata } : song;
  }

  private newEntryId() { return `entry-${++this.entrySeq}`; }
  private newEntryIds(songs: Song[]) { return songs.map(() => this.newEntryId()); }
  /** 预约条目在当前队列中的位置；已被移除或不在该队列时为 -1。 */
  private reservedIndex(source: QueueSource) {
    return this.requestedNext?.source === source ? this.entryIds[source].indexOf(this.requestedNext.id) : -1;
  }
  private dropStaleReservation() {
    const next = this.requestedNext;
    if (next && !this.entryIds[next.source].includes(next.id)) this.requestedNext = null;
  }

  // Array lengths and indexes stay unchanged, so stable entry ids stay aligned.
  // One-shot markers must follow the replacement object.
  private refreshEntries(change: (song: Song) => Song) {
    const refresh = (old: Song) => {
      const next = change(old);
      if (next !== old && this.isOneShot(old)) this.oneShotSongs.add(next);
      return next;
    };
    for (const key of ["local","mixed","temporary"] as const) this.queues[key] = this.queues[key].map(refresh);
    if (this.previousMix) this.previousMix.songs = this.previousMix.songs.map(refresh);
  }
  /** A committed library merge changes references, never the active media. */
  remapLocalTracks(ids: Record<string, string>) {
    if (this.disposed || !Object.keys(ids).length) return;
    const remap = (song: Song): Song => song.source === "local" && ids[song.id] ? { ...song, id: ids[song.id] } : song;
    this.refreshEntries(remap);
    this.history = this.history.map(remap);
    if (this.playlistSnapshot) this.playlistSnapshot = { ...this.playlistSnapshot, songs: this.playlistSnapshot.songs.map(remap) };
    const oldKey = this.activeSong ? songKey(this.activeSong) : null;
    if (this.activeSong) this.activeSong = remap(this.activeSong);
    const nextKey = this.activeSong ? songKey(this.activeSong) : null;
    if (this.pending?.key === oldKey && nextKey) this.pending.key = nextKey;
    if (this.resolvedSong) this.resolvedSong = { ...this.resolvedSong, key: nextKey ?? this.resolvedSong.key, song: remap(this.resolvedSong.song) };
    if (this.savedPosition && oldKey && nextKey && this.savedPosition.key === oldKey) {
      this.savedPosition = { ...this.savedPosition, key: nextKey };
    }
    if (oldKey !== nextKey && this.loadedKey === oldKey && nextKey) {
      this.loadedKey = nextKey;
      this.unbindMedia?.();
      this.bindMedia(nextKey);
    }
    this.lyricRequests.cancel();
    this.emit();
  }

  /** Called only after a durable metadata commit. Never touches media or play intent. */
  updateLocalTrackMetadata(track: Track) {
    if (this.disposed || track.ref.source !== "local" || track.sessionUrl) return;
    const song = toSong(track);
    const previous = this.displaySong;
    const changed = previous?.name !== song.name || previous?.artist !== song.artist || previous?.album !== song.album;
    this.localMetadata.set(song.id, { name: song.name, artist: song.artist, album: song.album });
    this.refreshEntries(item => item.id === song.id ? this.withLocalMetadata(item) : item);
    if (this.resolvedSong) this.resolvedSong = { ...this.resolvedSong, song: this.withLocalMetadata(this.resolvedSong.song) };
    if (this.activeSong?.source === "local" && this.activeSong.id === song.id && !this.activeSong.localUrl) {
      this.activeSong = this.withLocalMetadata(this.activeSong);
      if (changed) { this.lyricRequests.cancel(); void this.refreshLocalLyrics(); }
    }
    this.emit();
    if (this.song?.source === "local" && this.song.id === song.id) void this.refreshCover();
  }

  /** Artwork never joins the playback promise or changes the Audio resource. */
  async refreshCover() {
    const song = this.displaySong;
    const requestId = this.coverRequests.start(), generation = this.mediaGeneration;
    const current = () => !this.disposed && generation === this.mediaGeneration && this.coverRequests.isCurrent(requestId)
      && this.song?.source === song?.source && this.song?.id === song?.id;
    this.coverError = "";
    if (!song || song.source !== "local" || song.localUrl) { this.coverUrl = song?.pic ?? ""; this.emit(); return; }
    try {
      const url = await musicInvoke<string | null>(musicContext(this.coverRequests, requestId), "library_resolve_cover", { trackId: song.id, refreshMissing: true });
      if (current()) {
        this.coverUrl = url ?? "";
        // 通过 refreshEntries 迁移 oneShotSongs 标记，并覆盖 local/mixed/temporary/previousMix 全部队列。
        this.refreshEntries(item => item.source === "local" && item.id === song.id && item.pic !== this.coverUrl ? { ...item, pic: this.coverUrl } : item);
        if (this.resolvedSong) this.resolvedSong = { ...this.resolvedSong, song: { ...this.resolvedSong.song, pic: this.coverUrl } };
        this.emit();
      }
    } catch (error) {
      if (current() && !(error instanceof RequestCancelled)) { this.coverUrl = ""; this.coverError = "封面加载失败：" + String(error); this.emit(); }
    }
  }

  private async loadSong(s: Song, key: string) {
    this.stopMedia();
    const requestId = this.requests.start();
    const generation = this.mediaGeneration;
    const current = () => !this.disposed && generation === this.mediaGeneration && this.requests.isCurrent(requestId);
    this.activeSong = this.withLocalMetadata(s); this.loadedKey = null; this.resolvedSong = null;
    this.loading = true; this.error = ""; this.lyrics = ""; this.cur = 0; this.dur = 0; this.bufferedRatio = 0; this.emit();
    void this.refreshCover();
    try {
      const ctx = musicContext(this.requests, requestId);
      // A cached lease must not reopen before its previous stream cancellation commits.
      // Local playback never waits for an online media session.
      if (s.source !== "local" && this.mediaStop) { await this.mediaStop; if (!current()) return; }
      const { url, resolvedTrack, notice, release, suspend } = await musicService.resolvePlayback(fromSong(s), ctx);
      if (!current()) { release?.(); return; }
      key = songKey(this.activeSong ?? s);
      this.releaseMedia = release;
      this.suspendMedia = suspend;
      const resolved = toSong(resolvedTrack);
      if (resolved.source === "local" && this.activeSong?.source === "local") resolved.id = this.activeSong.id;
      const display = this.withLocalMetadata(resolved);
      if (display.source === "local") display.pic = this.coverUrl;
      this.resolvedSong = { key, song: display };
      if (display.source !== "local") { this.coverUrl = display.pic; }
      this.audio.src = url;
      this.loadedKey = key;
      this.bindMedia(key);
      if (this.savedPosition?.key === key) {
        const position = this.savedPosition.time;
        this.savedPosition = null;
        await mediaMetadata(this.audio, ctx.signal);
        if (!current()) return;
        if (!Number.isFinite(this.audio.duration) || position < this.audio.duration) this.audio.currentTime = position;
      }
      this.audioDiagnostic('src_assigned');
      this.playIntent = true;
      this.error = notice ?? "";
      // Lyrics settle independently of autoplay and may be refreshed in place.
      void this.loadLyrics(resolvedTrack.ref.source === "local" ? fromSong(display) : resolvedTrack);
      await this.audio.play();
      if (this.disposed) { this.stopMedia(); return; }
      if (current()) {
        this.syncPlaying();
        if (this.playIntent && this.playing) {
          this.autoRun = null;
          this.canAdvance = true;
          recordTrackPlay(s);
        }
      }
    } catch (error) {
      if (current() && !(error instanceof RequestCancelled)) {
        if (String(error) !== NETEASE_UNAVAILABLE_MESSAGE) this.audioDiagnostic('resolve_or_play_rejected');
        if (["netease", "kugou", "qqmusic"].includes(s.source) && this.loadedKey && this.audio.error && [2, 4].includes(this.audio.error.code)) {
          await this.recoverMedia(); return;
        }
        musicService.invalidate(fromSong(s));
        // Autoplay rejection does not invalidate the media already assigned.
        // A subsequent user gesture can resume it without another URL lookup.
        if (this.audio.error) this.loadedKey = null;
        this.playIntent = false; this.canAdvance = false; this.syncPlaying();
        if (s.source === "local" && !(error instanceof DOMException && error.name === "NotAllowedError")
          && !String(error).includes("file_missing")) this.localFailure(s.id, "损坏/无法播放");
        this.error = playbackErrorMessage(error, s.source); this.emit();
        if (this.autoRun && !(error instanceof DOMException && error.name === "NotAllowedError")) this.skipFailed(this.autoRun);
      }
    } finally {
      if (current()) {
        this.loading = false; this.syncPlaying(); this.emit();
        // Very short media can end while play() is still settling.
        if (this.audio.ended) this.checkNaturalEnd?.();
      }
    }
  }

  setQueue(q: Song[], i: number) {
    if (this.disposed) return Promise.resolve();
    this.playlistSnapshot = null;
    this.history = []; this.requestedNext = null; this.savedPosition = null;
    if (!q.length) { this.clearQueue(); return Promise.resolve(); }
    const selected = q[i];
    if (!selected) return Promise.resolve();
    const source = fromSong(selected).ref.source;
    this.queue = q;
    this.emit();
    const index = q.slice(0, i).filter(song => fromSong(song).ref.source === source).length;
    return this.playAt(index, false, source);
  }
  /**
   * Playlist playback follows the saved order, including songs from different sources.
   * `playlistId` 让之后歌单的增删/重排可以同步到 active 队列；传 `null` 表示这不是
   * “完整歌单起播”（例如批量「播放所选」的子集），不记录同步快照，歌单变化不会改写它。
   */
  playPlaylist(songs: Song[], index: number, combined = false, playlistId?: string | null) {
    if (this.disposed || !songs[index]) return Promise.resolve();
    const list = [...songs];
    const snapshotId = playlistId === null ? undefined : playlistId;
    if (!combined && list.every(song => song.source === list[index].source)) {
      const task = this.setQueue(list, index);
      // setQueue 会按来源分组并播放；记录这份歌单快照用于后续编辑同步。
      this.playlistSnapshot = playlistId === null ? null : { source: this.activeQueue, songs: list, playlistId: snapshotId };
      return task;
    }
    this.history = []; this.requestedNext = null; this.savedPosition = null;
    this.queues.mixed = list;
    this.entryIds.mixed = this.newEntryIds(list);
    this.indexes.mixed = -1;
    this.playlistSnapshot = playlistId === null ? null : { source: "mixed", songs: list, playlistId: snapshotId };
    return this.playAt(index, false, "mixed");
  }

  /**
   * 用歌单页最新的完整顺序刷新正在播放的 active 队列，而不重启当前音频。
   * 仅当 active 队列仍是最近一次 playPlaylist 的原样快照（未被队列拖拽、插播、增删改动），
   * 且当前播放曲目依然在新列表中时才应用；任何不确定的情况都返回 false 并保持队列不变。
   * 注意：这不会改变 per-source 队列，也不会切换 activeQueue。
   * 传 playlistId（与 playPlaylist 的第四个参数一致）可精确区分“编辑当前歌单”与“打开别的歌单”；
   * 没有明确身份时不允许同步，即使两份歌单内容完全相同。
   * 以 `playPlaylist(..., null)` 起播的子集队列没有快照，因此永远不会被同步改写。
   */
  syncActivePlaylist(songs: Song[], playlistId?: string): boolean {
    if (this.disposed || !songs.length) return false;
    const snapshot = this.playlistSnapshot;
    if (!snapshot || snapshot.source !== this.activeQueue) return false;
    if (!sameQueueEntries(this.queue, snapshot.songs)) return false;
    if (!playlistId || snapshot.playlistId !== playlistId) return false;
    // 单音源队列绝不写入外源歌曲（例如本地歌单播放中升级为综合歌单并加入在线曲目）。
    if (this.activeQueue !== "mixed" && this.activeQueue !== "temporary"
      && songs.some(song => fromSong(song).ref.source !== this.activeQueue)) return false;
    const current = this.song;
    const oldQueue = this.queue, oldIds = this.entryIds[this.activeQueue], oldIndex = this.indexes[this.activeQueue];
    if (!current || oldIndex < 0 || oldIndex >= oldQueue.length) return false;
    // 按出现顺序把旧条目的 id 映射到新列表：重排/新增/删除后同一条目仍保留
    // 自己的 id，当前播放项和预约下一首都跟随条目而不是对象引用或文本。
    const entryKey = (song: Song) => `${song.source}\u0000${song.id}`;
    const pools = new Map<string, string[]>();
    oldQueue.forEach((song, i) => {
      const key = entryKey(song);
      const pool = pools.get(key) ?? [];
      pool.push(oldIds[i]);
      pools.set(key, pool);
    });
    const mappedIds = songs.map(song => pools.get(entryKey(song))?.shift() ?? this.newEntryId());
    let nextIndex = mappedIds.indexOf(oldIds[oldIndex]);
    if (nextIndex < 0) {
      // 被删的是当前曲的同曲重复条目之一，但同曲仍在列表中：仍视为当前曲未离开。
      nextIndex = songs.findIndex(song => song.source === current.source && song.id === current.id);
      if (nextIndex < 0) return false;
      mappedIds[nextIndex] = oldIds[oldIndex];
    }
    this.queues[this.activeQueue] = [...songs];
    this.entryIds[this.activeQueue] = mappedIds;
    this.indexes[this.activeQueue] = nextIndex;
    this.dropStaleReservation();
    this.playlistSnapshot = { source: this.activeQueue, songs: [...songs], playlistId: snapshot.playlistId ?? playlistId };
    this.emit();
    return true;
  }

  addToCombinedQueue(songs: Song[]) {
    return this.append(songs, "mixed");
  }
  addToCurrentQueue(songs: Song[]) {
    return this.append(songs, songs.some(song => song.source !== this.activeQueue)
      ? this.mixedTarget(this.activeQueue) : this.activeQueue, this.activeQueue);
  }
  private append(songs: Song[], target: QueueSource, base: QueueSource = target) {
    if (this.disposed) return 0;
    const seen = new Set(this.queues[base].map(songKey));
    const additions = songs.filter(song => {
      const key = songKey(song);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (additions.length) {
      this.preserveMix(target, base);
      this.queues[target] = [...this.queues[base], ...additions];
      this.entryIds[target] = [...this.entryIds[base], ...this.newEntryIds(additions)];
      this.indexes[target] = this.indexes[base];
      if (target !== base && this.requestedNext?.source === base) this.requestedNext = { ...this.requestedNext, source: target };
      this.dropStaleReservation();
      if (target !== base) this.activeQueue = target;
      this.emit();
    }
    return additions.length;
  }

  queueTrack(song: Song, position: "next" | "end" | number, useCurrentQueue = false): number {
    if (this.disposed) throw Error("播放器已关闭。");
    const source = fromSong(song).ref.source;
    const useActive = useCurrentQueue && (this.queue.length > 0 || this.mixedQueue || this.activeQueue === source);
    const previousQueue = useActive ? this.activeQueue : source;
    const targetQueue = useActive && previousQueue !== source ? this.mixedTarget(previousQueue) : previousQueue;
    const queue = this.queues[previousQueue].slice();
    const ids = this.entryIds[previousQueue].slice();
    const current = this.indexes[previousQueue];
    let index: number;
    let existingId: string | undefined;
    let entryId: string;
    if (typeof position === "number") {
      if (!Number.isSafeInteger(position) || position < 0 || position > queue.length) {
        throw Error("当前队列可插入的位置为第 1 至第 " + (queue.length + 1) + " 首。");
      }
      index = position;
      entryId = this.newEntryId();
    } else {
      // Move one existing upcoming entry when the user asks to reprioritize that song.
      const existing = queue.findIndex((entry, i) => i > current && entry.id === song.id && entry.source === song.source);
      if (existing >= 0) { queue.splice(existing, 1); existingId = ids.splice(existing, 1)[0]; }
      index = position === "next" ? current + 1 : queue.length;
      if (position === "next") { song = { ...song }; entryId = this.newEntryId(); }
      else entryId = existingId ?? this.newEntryId();
    }
    this.preserveMix(targetQueue, previousQueue);
    queue.splice(index, 0, song);
    ids.splice(index, 0, entryId);
    if (position === "next") {
      this.requestedNext = { source: targetQueue, id: entryId };
    } else if (existingId && this.requestedNext?.source === targetQueue && this.requestedNext.id === existingId) {
      // Moving the reserved entry to the end keeps the reservation on that entry.
      this.requestedNext = { source: targetQueue, id: entryId };
    }
    const idle = !this.song && !this.playing && !this.loading;
    this.queues[targetQueue] = queue;
    this.entryIds[targetQueue] = ids;
    this.indexes[targetQueue] = current >= index ? current + 1 : current;
    if (useActive || idle) this.activeQueue = targetQueue;
    if (targetQueue !== previousQueue && this.requestedNext?.source === previousQueue) {
      this.requestedNext = { ...this.requestedNext, source: targetQueue };
    }
    this.dropStaleReservation();
    this.emit();
    return index;
  }
  /** 一次性插播：插到下一首，播完或切走自动出队，不破坏原歌单顺序。 */
  insertOneShot(songs: Song[], useCurrentQueue = true): number {
    if (this.disposed || !songs.length) return -1;
    const copies = songs.map(song => {
      const copy: Song = { ...song };
      this.oneShotSongs.add(copy);
      return copy;
    });
    const hasActive = this.queue.length > 0 && this.index >= 0;
    const allSameSource = copies.every(song => fromSong(song).ref.source === fromSong(copies[0]).ref.source);
    const firstSource = fromSong(copies[0]).ref.source;
    if (!hasActive && !this.queue.length) {
      const targetQueue: QueueSource = allSameSource && !this.queues[firstSource].length ? firstSource : this.mixedTarget(this.activeQueue);
      this.preserveMix(targetQueue, this.activeQueue);
      this.queues[targetQueue] = copies;
      this.entryIds[targetQueue] = this.newEntryIds(copies);
      this.indexes[targetQueue] = -1;
      void this.playAt(0, false, targetQueue);
      return 0;
    }
    const prevQueue = useCurrentQueue ? this.activeQueue : (allSameSource ? firstSource : "mixed");
    const needsMixed = prevQueue !== "mixed" && (!allSameSource || prevQueue !== firstSource);
    const targetQueue: QueueSource = needsMixed ? this.mixedTarget(prevQueue) : prevQueue;
    const base = this.queues[prevQueue].slice();
    const ids = this.entryIds[prevQueue].slice();
    const currentIdx = this.indexes[prevQueue];
    // 紧跟在已有待播一次性插播曲目之后，避免连续插播逆序
    let insertAt = currentIdx + 1;
    let nextCurrent = currentIdx;
    if (prevQueue === this.activeQueue && currentIdx >= 0 && currentIdx === base.length - 1) {
      // 当前曲在队尾时，“下一首”在循环顺序上落到队首；插在已待播插播之后，
      // 并把当前索引顺移，否则插播会等到绕完一整圈才播放。
      insertAt = 0;
      while (insertAt < base.length && this.oneShotSongs.has(base[insertAt])) insertAt++;
      nextCurrent = currentIdx + copies.length;
    } else {
      while (insertAt < base.length && this.oneShotSongs.has(base[insertAt])) insertAt++;
    }
    base.splice(insertAt, 0, ...copies);
    ids.splice(insertAt, 0, ...this.newEntryIds(copies));
    this.preserveMix(targetQueue, prevQueue);
    this.queues[targetQueue] = base;
    this.entryIds[targetQueue] = ids;
    this.indexes[targetQueue] = nextCurrent;
    if (useCurrentQueue) this.activeQueue = targetQueue;
    if (useCurrentQueue && targetQueue !== prevQueue && this.requestedNext?.source === prevQueue) {
      this.requestedNext = { ...this.requestedNext, source: targetQueue };
    }
    this.dropStaleReservation();
    if (!hasActive) void this.playAt(insertAt, false, targetQueue);
    this.emit();
    return insertAt;
  }

  /** 队列拖拽调序或一键移到下一首，保持当前播放索引准确不跳歌。 */
  moveQueueItem(fromIndex: number, toIndex: number, source: QueueSource = this.activeQueue, asNext = false) {
    if (this.disposed) return;
    const list = this.queues[source];
    const ids = this.entryIds[source];
    if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length) return;
    if (fromIndex === toIndex && !asNext) return;
    const next = list.slice();
    const nextIds = ids.slice();
    if (asNext && source === this.activeQueue) {
      // A single Song can appear multiple times in the same playlist.
      const entry = { ...next[fromIndex] };
      if (this.isOneShot(next[fromIndex])) this.oneShotSongs.add(entry);
      next[fromIndex] = entry;
      nextIds[fromIndex] = this.newEntryId();
      this.requestedNext = { source: this.activeQueue, id: nextIds[fromIndex] };
    }
    const [moved] = next.splice(fromIndex, 1);
    const [movedId] = nextIds.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    nextIds.splice(toIndex, 0, movedId);
    const cur = this.indexes[source];
    let nextCur = cur;
    if (cur === fromIndex) nextCur = toIndex;
    else if (fromIndex < cur && toIndex >= cur) nextCur = cur - 1;
    else if (fromIndex > cur && toIndex <= cur) nextCur = cur + 1;
    this.queues[source] = next;
    this.entryIds[source] = nextIds;
    this.indexes[source] = nextCur;
    this.emit();
  }

  addToQueue(s: Song) {
    if (this.disposed) return;
    const source = fromSong(s).ref.source;
    this.queues[source] = [...this.queues[source], s];
    this.entryIds[source] = [...this.entryIds[source], this.newEntryId()];
    this.emit();
  }
  playAt(i: number, restart = false, source: QueueSource = this.activeQueue, run: PlayerEngine["autoRun"] = null): Promise<void> {
    if (this.disposed || i < 0 || i >= this.queues[source].length) return Promise.resolve();
    this.autoRun = run;
    if (!run) this.skipNotice = "";
    const prevSource = this.activeQueue;
    const prevIndex = this.indexes[prevSource];
    const leaving = prevIndex >= 0 ? this.queues[prevSource][prevIndex] : undefined;
    const stayingSame = prevSource === source && prevIndex === i;
    if (leaving && this.oneShotSongs.has(leaving) && !stayingSame) {
      this.oneShotSongs.delete(leaving);
      const leavingId = this.entryIds[prevSource][prevIndex];
      this.queues[prevSource] = this.queues[prevSource].filter((_, idx) => idx !== prevIndex);
      this.entryIds[prevSource] = this.entryIds[prevSource].filter((_, idx) => idx !== prevIndex);
      if (this.requestedNext?.source === prevSource && this.requestedNext.id === leavingId) this.requestedNext = null;
      if (prevSource === source) {
        if (i > prevIndex) i--;
        if (i >= this.queues[source].length) i = Math.max(0, this.queues[source].length - 1);
      } else {
        this.indexes[prevSource] = -1;
      }
      if (!this.queues[source].length) {
        this.clearQueue(source);
        return Promise.resolve();
      }
    }
    if (!stayingSame) {
      this.savedPosition = null;
      if (!this.isOneShot(this.queues[source][i]) || source !== prevSource) this.requestedNext = null;
      else if (this.requestedNext?.source === source && this.requestedNext.id === this.entryIds[source][i]) {
        // 被预约的条目本身是插播：播放它就视为预约已兑现。
        this.requestedNext = null;
      }
    }
    const switched = this.activeQueue !== source;
    this.activeQueue = source;
    if (this.index !== i) { this.index = i; this.emit(); }
    else if (switched) this.emit();
    return this.playSong(this.queue[i], restart);
  }
  removeFromQueue(i: number, source: QueueSource = this.activeQueue) {
    const queue = this.queues[source];
    if (this.disposed || i < 0 || i >= queue.length) return;
    const removedId = this.entryIds[source][i];
    if (this.requestedNext?.source === source && this.requestedNext.id === removedId) {
      this.requestedNext = null;
    }
    const song = queue[this.indexes[source]];
    this.queues[source] = queue.filter((_, index) => index !== i);
    this.entryIds[source] = this.entryIds[source].filter((_, index) => index !== i);
    const current = this.indexes[source];
    this.indexes[source] = !song || i === current ? -1 : i < current ? current - 1 : current;
    this.emit();
    if (source === this.activeQueue && song && this.index < 0) {
      if (this.queue.length) this.selectAfterRemoval(Math.min(i, this.queue.length - 1));
      else this.clearQueue(source);
    }
  }
  private selectAfterRemoval(index: number) {
    if (this.playIntent || this.playing || (this.loading && !this.recovery)) { void this.playAt(index); return; }
    this.cancelPending();
    this.index = index;
    this.activeSong = null; this.resolvedSong = null; this.savedPosition = null;
    this.cur = 0; this.dur = 0; this.lyrics = ""; this.error = ""; this.bufferedRatio = 0;
    this.emit();
  }
  clearQueue(source: QueueSource = this.activeQueue) {
    if (this.disposed) return;
    this.queues[source] = []; this.entryIds[source] = []; this.indexes[source] = -1;
    if (source === this.activeQueue) {
      this.savedPosition = null; this.requestedNext = null;
      this.cancelPending(); this.activeSong = null; this.resolvedSong = null;
      this.cur = 0; this.dur = 0; this.lyrics = ""; this.error = "";
    } else if (this.requestedNext?.source === source) this.requestedNext = null;
    this.emit();
  }
  removeLocalTrack(id: string) { this.removeLocalTracks([id]); }
  removeLocalTracks(ids: string[]) {
    if (this.disposed) return;
    const removed = new Set(ids);
    const keep = (song: Song) => song.source !== "local" || !removed.has(song.id);
    if (this.previousMix) {
      const { songs, index } = this.previousMix;
      const kept = songs.filter(keep);
      this.previousMix = kept.length ? { songs: kept, index: index < 0 ? -1 : Math.min(kept.length-1,songs.slice(0,index).filter(keep).length) } : undefined;
    }
    const current = this.song;
    let fallback = 0;
    for (const source of ["local", "mixed", "temporary"] as const) {
      const queue = this.queues[source];
      const index = this.indexes[source];
      const before = index < 0 ? 0 : queue.slice(0, index).filter(keep).length;
      this.queues[source] = queue.filter(keep);
      this.entryIds[source] = this.entryIds[source].filter((_, i) => keep(queue[i]));
      this.indexes[source] = index >= 0 && queue[index] && keep(queue[index]) ? before : -1;
      if (source === this.activeQueue) fallback = before;
    }
    this.dropStaleReservation();
    if (current && !keep(current)) {
      if (this.queue.length) this.selectAfterRemoval(Math.min(fallback, this.queue.length - 1));
      else this.clearQueue();
    } else this.emit();
  }
  private skipFailed(run: NonNullable<PlayerEngine["autoRun"]>) {
    if (this.autoRun !== run || !this.song || this.disposed) return;
    const failed = this.song;
    run.failed.add(songKey(failed));
    const offset = this.queue.findIndex((_, i) => !run.failed.has(songKey(this.queue[(this.index + 1 + i) % this.queue.length])));
    if (offset < 0 || run.failed.size > 3) { this.autoRun = null; return; }
    run.reasons.push(failed.name + "（" + this.error + "）");
    this.skipNotice = "已跳过 " + run.reasons.join("、");
    const target = (this.index + offset + 1) % this.queue.length;
    void this.playAt(target, true, this.activeQueue, run);
  }
  next() { this.advance(false); }
  private advance(automatic: boolean) {
    if (!this.queue.length) return;
    const run = automatic ? { failed: new Set<string>(), reasons: [] as string[] } : null;
    this.skipNotice = "";
    const curSong = this.queue[this.index];
    if (curSong && this.oneShotSongs.has(curSong) && this.queue.length === 1) {
      this.oneShotSongs.delete(curSong);
      this.clearQueue(this.activeQueue);
      return;
    }
    const nextIdx = (this.index + 1) % this.queue.length;
    const nextSong = this.queue[nextIdx];
    if (this.mode === "shuffle" && curSong && !this.isOneShot(curSong)) {
      this.history.push(curSong);
      if (this.history.length > 100) this.history.shift();
    }
    const reserved = this.reservedIndex(this.activeQueue);
    const nextIsOneShot = this.isOneShot(nextSong);
    const reservedNext = reserved >= 0 && reserved !== this.index;
    if (!nextIsOneShot && reservedNext) {
      // 预约条目被歌单同步/拖拽移到别处后仍要作为下一首；插播曲目优先播完。
      void this.playAt(reserved, true, this.activeQueue, run);
      return;
    }
    if (this.mode === "shuffle" && this.queue.length > 1 && !nextIsOneShot) {
      let rand = Math.floor(Math.random() * (this.queue.length - 1));
      if (rand >= this.index) rand += 1;
      void this.playAt(rand, true, this.activeQueue, run);
      return;
    }
    void this.playAt(nextIdx, true, this.activeQueue, run);
  }
  prev() {
    if (!this.queue.length) return;
    const curSong = this.queue[this.index];
    if (curSong && this.oneShotSongs.has(curSong) && this.queue.length === 1) {
      this.oneShotSongs.delete(curSong);
      this.clearQueue(this.activeQueue);
      return;
    }
    while (this.mode === "shuffle" && this.history.length) {
      const target = this.history.pop()!;
      const targetKey = songKey(target);
      const previous = this.queue.findIndex(item => songKey(item) === targetKey);
      if (previous >= 0 && previous !== this.index) { void this.playAt(previous, true); return; }
    }
    void this.playAt((this.index - 1 + this.queue.length) % this.queue.length, true);
  }
  private async resume() {
    const attempt = ++this.playbackAttempt;
    const generation = this.mediaGeneration;
    const current = () => !this.disposed && generation === this.mediaGeneration && attempt === this.playbackAttempt;
    this.playIntent = true;
    try {
      await this.audio.play();
      if (this.disposed) { this.stopMedia(); return; }
      if (generation === this.mediaGeneration && !this.playIntent) {
        this.audio.pause(); this.syncPlaying(); this.emit(); return;
      }
      if (current()) {
        this.syncPlaying(); this.canAdvance = this.playIntent && this.playing;
        if (this.error.startsWith("播放失败") || this.error.startsWith("获取播放地址失败") || this.error === "请点击播放继续收听") this.error = "";
        this.emit();
      }
    }
    catch (error) {
      if (current()) {
        if (["netease", "kugou", "qqmusic"].includes(this.activeSong?.source ?? "") && this.loadedKey && this.audio.error && [2, 4].includes(this.audio.error.code)) {
          await this.recoverMedia(); return;
        }
        if (this.activeSong) musicService.invalidate(fromSong(this.activeSong));
        if (this.audio.error) this.loadedKey = null;
        this.playIntent = false; this.canAdvance = false; this.syncPlaying();
        this.error = "播放失败：" + String(error); this.emit();
      }
    }
  }
  toggle() {
    if (this.disposed) return;
    if (this.recovery) {
      this.playIntent = !this.playIntent; this.canAdvance = false;
      if (!this.playIntent) this.audio.pause();
      this.syncPlaying(); this.emit(); return;
    }
    if (this.loading) { this.cancelPending(); return; }
    if (!this.audio.src || !this.loadedKey) {
      const selected = this.song ?? this.activeSong;
      if (selected) void this.playSong(selected);
      else if (this.queue.length) void this.playAt(0);
      return;
    }
    if (!this.audio.paused) {
      this.clearStall();
      this.playbackAttempt++; this.playIntent = false; this.canAdvance = false;
      this.audio.pause(); this.syncPlaying(); this.emit(); return;
    }
    // Resume the existing media buffer, even if the URL cache has expired.
    void this.resume();
  }
  playFrom(t: number) {
    const song = this.song;
    if (this.disposed || !song || this.loadedKey !== songKey(song) || !Number.isFinite(t)) return;
    if (this.recovery) {
      this.playIntent = true;
      this.seek(t);
    } else if (this.audio.src && !this.audio.error) {
      const needsResume = this.audio.paused || this.audio.ended;
      this.seek(t);
      if (needsResume) return this.resume();
    }
  }
  seek(t: number) {
    if (this.disposed || !Number.isFinite(t)) return;
    t = Math.max(0, t);
    if (this.recovery) this.recovery.position = t;
    if (!this.recovery || this.audio.readyState >= 1) this.audio.currentTime = t;
    this.cur = t; this.emit();
  }
  setVolume(v: number) { if (this.disposed) return; this.volume = v; this.audio.volume = v; this.emit(); }
  setMode(mode: "all" | "one" | "shuffle") {
    if (this.disposed || this.mode === mode) return;
    this.mode = mode;
    this.emit();
  }
  toggleMode() {
    if (this.disposed) return;
    this.mode = this.mode === "all" ? "one" : this.mode === "one" ? "shuffle" : "all";
    this.emit();
  }
}

export const player = PlayerEngine.create();
if (import.meta.hot) {
  import.meta.hot.dispose(() => { player.prepareReplacement(); releasePlayerOwner(player); });
}

export { parseLrc } from "./music/lrc";

export const fmtTime = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${r < 10 ? "0" : ""}${r}`;
};
