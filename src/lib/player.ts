import { NETEASE_UNAVAILABLE_MESSAGE, playbackErrorMessage } from "./music/errors";
import { mediaDeadline, mediaMetadata } from "./music/mediaRecovery";
/* 音乐播放引擎（Word APP5 需求3）：全局单例，切页/关闭面板不断播 */
import { RequestScope, RequestCancelled } from "./requests";
import { fromSong, sourceId, toSong, trackKey } from "./music/bridge";
import { musicContext, musicInvoke } from "./music/context";
import { musicService } from "./music/service";
import type { Song, SourceId, Track } from "./music/types";
import { replacePlayerOwner, releasePlayerOwner } from "./playerOwner";
import { saveQueueSession, takeQueueSession, type QueueSource } from "./playerSession";
export type { Song } from "./music/types";

type Listener = () => void;
const songKey = (song: Song) => trackKey(fromSong(song));

export class PlayerEngine {
  audio = new Audio();
  private queues: Record<QueueSource, Song[]> = { netease: [], kugou: [], qqmusic: [], local: [], mixed: [] };
  private indexes: Record<QueueSource, number> = { netease: -1, kugou: -1, qqmusic: -1, local: -1, mixed: -1 };
  private activeQueue: QueueSource = "netease";
  get queue() { return this.queues[this.activeQueue]; }
  set queue(songs: Song[]) {
    if (!songs.length) { this.queues[this.activeQueue] = []; return; }
    const groups = new Map<SourceId, Song[]>();
    for (const song of songs) {
      const source = fromSong(song).ref.source;
      const group = groups.get(source) ?? [];
      group.push(song); groups.set(source, group);
    }
    for (const [source, group] of groups) this.queues[source] = group;
    this.activeQueue = fromSong(songs[0]).ref.source;
  }
  get index() { return this.indexes[this.activeQueue]; }
  set index(index: number) { this.indexes[this.activeQueue] = index; }
  get queueSource(): SourceId { return this.activeQueue === "mixed" ? sourceId(this.song?.source ?? this.queue[0]?.source ?? "local") : this.activeQueue; }
  get mixedQueue() { return this.activeQueue === "mixed"; }
  queueFor(source: QueueSource) { return this.queues[source]; }
  playingIndexFor(source: QueueSource) { return source === this.activeQueue ? this.index : -1; }
  playing = false;
  cur = 0;
  get lyricTime() {
    if (this.loadedKey && !this.loading && !this.recovery && this.audio.readyState >= 1) return this.audio.currentTime;
    return this.cur;
  }
  dur = 0;
  volume = 0.8;
  mode: "all" | "one" = "all";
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
    const session = takeQueueSession();
    if (session) {
      this.queues = session.queues; this.indexes = session.indexes;
      this.activeQueue = session.source;
    }
    this.unsubscribeAccount = musicService.onAccountChanged(source => this.invalidateUrls(source));
    this.audio.volume = this.volume;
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
        if (this.mode === "one") void this.playAt(this.index, true);
        else this.next();
      },
      timeupdate: () => { if (current() && !this.recovery) { this.cur = audio.currentTime; this.syncPlaying(); this.emit(); } },
      durationchange: () => { if (current()) { this.dur = Number.isFinite(audio.duration) ? audio.duration : 0; this.audioDiagnostic('durationchange');this.emit(); } },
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
        this.stopMedia();
        this.requests.cancel();
        this.loading = false;
        this.error = "歌曲无法播放（链接失效或格式不支持）";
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

  /** A committed library merge changes references, never the active media. */
  remapLocalTracks(ids: Record<string, string>) {
    if (this.disposed || !Object.keys(ids).length) return;
    const remap = (song: Song): Song => song.source === "local" && ids[song.id] ? { ...song, id: ids[song.id] } : song;
    this.queues.local = this.queues.local.map(remap);
    this.queues.mixed = this.queues.mixed.map(remap);
    const oldKey = this.activeSong ? songKey(this.activeSong) : null;
    if (this.activeSong) this.activeSong = remap(this.activeSong);
    const nextKey = this.activeSong ? songKey(this.activeSong) : null;
    if (this.pending?.key === oldKey && nextKey) this.pending.key = nextKey;
    if (this.resolvedSong) this.resolvedSong = { ...this.resolvedSong, key: nextKey ?? this.resolvedSong.key, song: remap(this.resolvedSong.song) };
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
    this.queues.local = this.queues.local.map(item => item.id === song.id ? this.withLocalMetadata(item) : item);
    this.queues.mixed = this.queues.mixed.map(item => item.id === song.id ? this.withLocalMetadata(item) : item);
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
        const updateCover = (item: Song) => item.source === "local" && item.id === song.id ? { ...item, pic: this.coverUrl } : item;
        this.queues.local = this.queues.local.map(updateCover);
        this.queues.mixed = this.queues.mixed.map(updateCover);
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
    this.loading = true; this.error = ""; this.lyrics = ""; this.cur = 0; this.dur = 0; this.emit();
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
      this.audioDiagnostic('src_assigned');
      this.playIntent = true;
      this.error = notice ?? "";
      // Lyrics settle independently of autoplay and may be refreshed in place.
      void this.loadLyrics(resolvedTrack.ref.source === "local" ? fromSong(display) : resolvedTrack);
      await this.audio.play();
      if (this.disposed) { this.stopMedia(); return; }
      if (current()) {
        this.syncPlaying();
        if (this.playIntent && this.playing) this.canAdvance = true;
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
    if (!q.length) { this.clearQueue(); return Promise.resolve(); }
    const selected = q[i];
    if (!selected) return Promise.resolve();
    const source = fromSong(selected).ref.source;
    this.queue = q;
    this.emit();
    const index = q.slice(0, i).filter(song => fromSong(song).ref.source === source).length;
    return this.playAt(index, false, source);
  }
  /** Playlist playback follows the saved order, including songs from different sources. */
  playPlaylist(songs: Song[], index: number, combined = false) {
    if (this.disposed || !songs[index]) return Promise.resolve();
    if (!combined && songs.every(song => song.source === songs[index].source)) return this.setQueue(songs, index);
    this.queues.mixed = [...songs];
    this.indexes.mixed = -1;
    return this.playAt(index, false, "mixed");
  }

  addToCombinedQueue(songs: Song[]) {
    if (this.disposed) return;
    const seen = new Set(this.queues.mixed.map(songKey));
    this.queues.mixed = [...this.queues.mixed, ...songs.filter(song => {
      const key = songKey(song);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })];
    this.emit();
  }

  queueTrack(song: Song, position: "next" | "end" | number, useCurrentQueue = false): number {
    if (this.disposed) throw Error("播放器已关闭。");
    const source = fromSong(song).ref.source;
    const useActive = useCurrentQueue && (this.queue.length > 0 || this.mixedQueue || this.activeQueue === source);
    const previousQueue = useActive ? this.activeQueue : source;
    const targetQueue = useActive && previousQueue !== source ? "mixed" : previousQueue;
    const queue = this.queues[previousQueue].slice();
    const current = this.indexes[previousQueue];
    let index: number;
    if (typeof position === "number") {
      if (!Number.isSafeInteger(position) || position < 0 || position > queue.length) {
        throw Error("当前队列可插入的位置为第 1 至第 " + (queue.length + 1) + " 首。");
      }
      index = position;
    } else {
      // Move one existing upcoming entry when the user asks to reprioritize that song.
      const existing = queue.findIndex((entry, i) => i > current && entry.id === song.id && entry.source === song.source);
      if (existing >= 0) queue.splice(existing, 1);
      index = position === "next" ? current + 1 : queue.length;
    }
    queue.splice(index, 0, song);
    const idle = !this.song && !this.playing && !this.loading;
    this.queues[targetQueue] = queue;
    this.indexes[targetQueue] = current >= index ? current + 1 : current;
    if (useActive || idle) this.activeQueue = targetQueue;
    this.emit();
    return index;
  }
  addToQueue(s: Song) {
    if (this.disposed) return;
    const source = fromSong(s).ref.source;
    this.queues[source] = [...this.queues[source], s]; this.emit();
  }
  playAt(i: number, restart = false, source: QueueSource = this.activeQueue): Promise<void> {
    if (this.disposed || i < 0 || i >= this.queues[source].length) return Promise.resolve();
    const switched = this.activeQueue !== source;
    this.activeQueue = source;
    if (this.index !== i) { this.index = i; this.emit(); }
    else if (switched) this.emit();
    return this.playSong(this.queue[i], restart);
  }
  removeFromQueue(i: number, source: QueueSource = this.activeQueue) {
    const queue = this.queues[source];
    if (this.disposed || i < 0 || i >= queue.length) return;
    const song = queue[this.indexes[source]];
    this.queues[source] = queue.filter((_, index) => index !== i);
    const current = this.indexes[source];
    this.indexes[source] = !song || i === current ? -1 : i < current ? current - 1 : current;
    this.emit();
    if (source === this.activeQueue && song && this.index < 0) {
      if (this.queue.length) void this.playAt(Math.min(i, this.queue.length - 1));
      else this.clearQueue(source);
    }
  }
  clearQueue(source: QueueSource = this.activeQueue) {
    if (this.disposed) return;
    this.queues[source] = []; this.indexes[source] = -1;
    if (source === this.activeQueue) {
      this.cancelPending(); this.activeSong = null; this.resolvedSong = null;
      this.cur = 0; this.dur = 0; this.lyrics = ""; this.error = "";
    }
    this.emit();
  }
  removeLocalTrack(id: string) { this.removeLocalTracks([id]); }
  removeLocalTracks(ids: string[]) {
    if (this.disposed) return;
    const removed = new Set(ids);
    const keep = (song: Song) => song.source !== "local" || !removed.has(song.id);
    const current = this.song;
    let fallback = 0;
    for (const source of ["local", "mixed"] as const) {
      const queue = this.queues[source];
      const index = this.indexes[source];
      const before = index < 0 ? 0 : queue.slice(0, index).filter(keep).length;
      this.queues[source] = queue.filter(keep);
      this.indexes[source] = index >= 0 && queue[index] && keep(queue[index]) ? before : -1;
      if (source === this.activeQueue) fallback = before;
    }
    if (current && !keep(current)) {
      if (this.queue.length) void this.playAt(Math.min(fallback, this.queue.length - 1));
      else this.clearQueue();
    } else this.emit();
  }
  next() { if (this.queue.length) this.playAt((this.index + 1) % this.queue.length, true); }
  prev() { if (this.queue.length) this.playAt((this.index - 1 + this.queue.length) % this.queue.length, true); }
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
  toggleMode() { if (this.disposed) return; this.mode = this.mode === "all" ? "one" : "all"; this.emit(); }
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
