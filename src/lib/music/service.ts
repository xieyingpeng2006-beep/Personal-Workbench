import { RequestCancelled } from "../requests";
import { assertCurrent, musicInvoke } from "./context";
import { trackKey, fromSong, toSong } from "./bridge";
import { MusicError } from "./errors";
import { onlineAdapter } from "./adapters/online";
import { netease } from "./adapters/netease";
import { local } from "./adapters/local";
import { LocalLyricCache } from "./lyricCache";
import { isDbReady } from "../db";
import { lyricStore, type StoredLyrics } from "./lyricStore";
import type { LyricResult, MusicSourceAdapter, PlaybackResource, RequestContext, SourceId, Track, NeteaseArtist, NeteasePlaylistDetail, Song } from "./types";

const normalize = (text: string) => text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, "").trim();
const lyricArtists = (artists: string[]) => artists.flatMap(artist => artist.split(/[\/、,，;；&]/)).map(normalize).filter(Boolean);
function lyricIdentity(track: Track) {
  const filename = !track.artists.length && /^(.*?)\s+-\s+(.+)$/.exec(track.title);
  return filename ? { title: filename[1], artists: [filename[2]] } : track;
}
const searchTitle = (title: string) => title.replace(/[（(]([^）)]*)[）)]/g, (whole, inside: string) =>
  /live|remix|version|\bver\b|acoustic|instrumental|伴奏|现场|翻唱|片段|版/i.test(inside) ? whole : "")
  .replace(/[\p{P}\p{S}]/gu, " ").replace(/\s+/g, " ").trim();
const simplifiedTitle = (title: string) => normalize(searchTitle(title));
export function localLyricMatch(track: Track, candidates: Track[], relaxed = false): Track | undefined {
  const wanted = lyricIdentity(track), artists = lyricArtists(wanted.artists);
  if (!normalize(wanted.title)) return undefined;
  const matches = candidates.filter(candidate => candidate.ref.source === "netease"
    && (normalize(candidate.title) === normalize(wanted.title) || (relaxed && !!simplifiedTitle(wanted.title)
      && simplifiedTitle(candidate.title) === simplifiedTitle(wanted.title)))
    && (!artists.length || lyricArtists(candidate.artists).some(artist => artists.includes(artist)))
    && (!track.durationMs || !candidate.durationMs || Math.abs(candidate.durationMs - track.durationMs) <= Math.max(3000, track.durationMs * .02)));
  const timed = track.durationMs ? matches.filter(candidate => candidate.durationMs
    && Math.abs(candidate.durationMs - track.durationMs!) <= Math.max(3000, track.durationMs! * .02)) : [];
  const unique = new Map((timed.length ? timed : matches).map(candidate => [trackKey(candidate), candidate]));
  return unique.size === 1 ? [...unique.values()][0] : undefined;
}
export class MusicService {
  private sources: Map<SourceId, MusicSourceAdapter>;
  private urls = new Map<string, PlaybackResource>();
  private pending = new Map<string, { source: SourceId; ctx: RequestContext; task: Promise<PlaybackResource> }>();
  private epoch = 0;
  private lyricCache = new LocalLyricCache();
  private lyricMisses = new Map<string, number>();
  private lyricCooldownUntil = 0;
  private lyricLookup: RequestContext | null = null;
  private accountListeners = new Set<(source: SourceId) => void>();
  private accountEpochs = new Map<SourceId, number>();
  constructor(adapters: MusicSourceAdapter[] = [netease, onlineAdapter("kugou"), onlineAdapter("qqmusic"), local]) {
    this.sources = new Map(adapters.map(adapter => [adapter.id, adapter]));
  }
  adapter(id: SourceId) {
    const adapter = this.sources.get(id);
    if (!adapter) throw new MusicError("unsupported", "未知音源");
    return adapter;
  }
  private version(source: SourceId) { return `${this.epoch}:${this.accountEpochs.get(source) ?? 0}`; }
  private async read<T>(ctx: RequestContext, task: () => Promise<T>, source: SourceId = "local"): Promise<T> {
    assertCurrent(ctx);
    const epoch = this.version(source);
    try {
      const value = await task();
      assertCurrent(ctx);
      if (epoch !== this.version(source)) throw new RequestCancelled();
      return value;
    } catch (error) {
      assertCurrent(ctx);
      if (epoch !== this.version(source)) throw new RequestCancelled();
      throw error;
    }
  }
  search(id: SourceId, query: string, ctx: RequestContext) {
    return this.read(ctx, () => this.adapter(id).search(query, ctx), id);
  }
  searchArtists(keyword: string, ctx: RequestContext, source: SourceId = "netease") {
    return this.read(ctx, () => musicInvoke<NeteaseArtist[]>(ctx, `${source}_search_artists`, { keyword }), source);
  }
  artistDetail(artistId: string, ctx: RequestContext, source: SourceId = "netease", name = "") {
    return this.read(ctx, () => musicInvoke<NeteaseArtist>(ctx, `${source}_get_artist_detail`, { artistId, ...(source === "kugou" ? { name } : {}) }), source);
  }
  artistSongs(artistId: string, ctx: RequestContext, source: SourceId = "netease", name = "") {
    return this.read(ctx, async () => (await musicInvoke<Song[]>(ctx, `${source}_get_artist_songs`, { artistId, ...(source === "kugou" ? { name } : {}) }))
      .map(song => toSong(fromSong(song))), source);
  }
  previewLyrics(track: Track, ctx: RequestContext) {
    return this.read(ctx, () => this.adapter(track.ref.source).lyrics(track.ref, ctx), track.ref.source);
  }
  lyrics(track: Track, ctx: RequestContext, options: { force?: boolean; target?: Track } = {}) {
    const epoch = this.version(track.ref.source);
    const current = () => { assertCurrent(ctx); if (epoch !== this.version(track.ref.source)) throw new RequestCancelled(); };
    return this.read(ctx, async () => {
      const target = options.target ?? track;
      const persistent = isDbReady() && !target.sessionUrl && ["local", "netease"].includes(target.ref.source);
      const key = this.lyricCache.key(target);
      // A user's explicit choice overrides the disk, which still wins over automatic matches.
      const local = track.ref.source === "local" ? await this.read(ctx, () => this.adapter("local").lyrics(track.ref, ctx), "local") : null;
      current();
      let stored: StoredLyrics | null = null;
      if (persistent) {
        try { stored = await lyricStore.read(target, key, ctx); }
        catch (cause) {
          current();
          if (!local || local.status === "none" || cause instanceof RequestCancelled) throw cause;
          return { ...local, notice: "读取手动歌词失败，暂用本地歌词" };
        }
      }
      current();
      if (stored?.binding) return { status: "available" as const, lrc: stored.binding.lrc,
        notice: stored.binding.kind === "imported_lrc" ? "已使用手动导入歌词" : "已使用手动匹配歌词" };
      if (local && local.status !== "none") return local;
      const saveCache = async (lrc: string, matched: Track, expires?: number) => {
        current();
        if (!stored) { this.lyricCache.set(key, lrc); return; }
        try {
          const saved = await lyricStore.put(target, key, matched.ref, lrc, stored.generation, ctx, expires);
          current(); if (saved) this.lyricCache.remove(key);
        } catch (error) {
          current();
          if (error instanceof RequestCancelled) throw error;
          // A rebuildable cache cannot prevent successfully fetched lyrics.
        }
      };
      // Probe the filesystem first on every request: newly added LRC always
      // takes precedence over a cached remote lyric, including after rescan.
      const result = local ?? await this.read(ctx, () => this.adapter(track.ref.source).lyrics(track.ref, ctx), track.ref.source);
      current();
      if (track.sessionUrl || result.status !== "none" || !["local", "netease"].includes(track.ref.source)
        || (track.ref.source !== "local" && !persistent)) return result;
      if (stored?.cache && !options.force) return { status: "available" as const, lrc: stored.cache.lrc };
      const cached = this.lyricCache.entry(key);
      if (cached && !options.force) {
        if (persistent) await saveCache(cached.lrc, track, cached.expires);
        return { status: "available" as const, lrc: cached.lrc };
      }
      if (!options.force && (this.lyricMisses.get(key) ?? 0) > Date.now()) return result;
      const title = lyricIdentity(track).title.trim();
      if (!title) return result;
      const blocked = (): LyricResult | undefined => Date.now() < this.lyricCooldownUntil
        ? { status: "none", lrc: "", notice: "暂无匹配歌词，网易云暂时拒绝请求，请稍后重新加载", retryAt: this.lyricCooldownUntil } : undefined;
      const cooldown = blocked();
      if (cooldown) return cooldown;
      if (this.lyricLookup && !this.lyricLookup.signal.aborted && this.lyricLookup.scope.isCurrent(this.lyricLookup.operationId)) {
        return { status: "none", lrc: "", notice: "正在匹配歌词，请稍后重新加载" };
      }
      this.lyricLookup = ctx;
      try {
        const identity = lyricIdentity(track);
        const plain = searchTitle(title);
        const combined = `${title} ${identity.artists.join(" ")}`.trim();
        const queries = [...new Set((track.ref.source === "local" ? [title, combined, plain] : [combined, title, plain]).filter(Boolean))];
        let remote: LyricResult = result;
        let matched = track;
        const tried = new Set<string>(track.ref.source === "netease" ? [trackKey(track)] : []);
        for (const [attempt, query] of queries.entries()) {
          current();
          const cooldown = blocked();
          if (cooldown) return cooldown;
          const page = await this.search("netease", query, ctx);
          current();
          const match = localLyricMatch(track, page.items, attempt > 0);
          if (!match || tried.has(trackKey(match))) continue;
          tried.add(trackKey(match));
          matched = match;
          remote = await this.read(ctx, () => this.adapter("netease").lyrics(match.ref, ctx), "netease");
          current();
          if (remote.status === "available") break;
        }
        current();
        if (remote.status === "available") {
          await saveCache(remote.lrc, matched); this.lyricMisses.delete(key);
        }
        else {
          if (this.lyricMisses.size >= 64) this.lyricMisses.delete(this.lyricMisses.keys().next().value!);
          this.lyricMisses.set(key, Date.now() + 60_000);
        }
        return remote;
      } catch (error) {
        current();
        if (track.ref.source === "local" && error instanceof MusicError && ["upstream_rejected", "permission", "unavailable"].includes(error.kind)) {
          this.lyricCooldownUntil = Date.now() + 60_000;
          return blocked()!;
        }
        throw error;
      } finally {
        if (this.lyricLookup === ctx) this.lyricLookup = null;
      }
    });
  }
  async accountStatus(id: SourceId, ctx?: RequestContext) {
    const epoch = this.accountEpochs.get(id);
    let value;
    try { value = await this.adapter(id).accountStatus(ctx); }
    catch (error) {
      if (ctx) assertCurrent(ctx);
      if (epoch !== this.accountEpochs.get(id)) throw new RequestCancelled();
      throw error;
    }
    if (ctx) assertCurrent(ctx);
    if (epoch !== this.accountEpochs.get(id)) throw new RequestCancelled();
    return value;
  }
  async saveAccount(id: SourceId, cookie: string) {
    if (!cookie.trim()) throw new MusicError("auth_required", "Cookie 不能为空，请检查账号凭证");
    await this.adapter(id).saveAccount(cookie.trim());
    this.accountCommitted(id);
  }
  accountCommitted(id: SourceId) {
    this.accountEpochs.set(id, (this.accountEpochs.get(id) ?? 0) + 1);
    this.invalidateUrls(id);
    if (id === "netease") {
      this.lyricCache.clear(); this.lyricMisses.clear(); this.lyricCooldownUntil = 0;
      if (isDbReady()) void lyricStore.invalidate().catch(() => { /* retry before next cache read */ });
    }
    // Successful disk commits must invalidate even after the initiating UI unmounts.
    this.accountListeners.forEach(listener => listener(id));
  }
  async clearAccount(id: SourceId) {
    await this.adapter(id).clearAccount();
    this.accountCommitted(id);
  }
  onAccountChanged(listener: (source: SourceId) => void) { this.accountListeners.add(listener); return () => { this.accountListeners.delete(listener); }; }
  playlists(id: SourceId, ctx: RequestContext) {
    const api = this.adapter(id).playlists;
    if (!api) return Promise.reject(new MusicError("unsupported", "该音源暂不支持歌单"));
    return this.read(ctx, () => api.list(ctx), id);
  }
  playlistTracks(id: SourceId, pid: string, ctx: RequestContext) {
    const api = this.adapter(id).playlists;
    if (!api) return Promise.reject(new MusicError("unsupported", "该音源暂不支持歌单"));
    return this.read(ctx, () => api.tracks(pid, ctx), id);
  }
  playlistDetail(pid: string, ctx: RequestContext, source: SourceId = "netease", total = 0) {
    return this.read(ctx, async () => {
      const detail = await musicInvoke<NeteasePlaylistDetail>(ctx, `${source}_get_playlist_detail`, { pid, ...(source === "kugou" ? { total } : {}) });
      if (String(detail.id) !== pid || (detail.complete !== false && detail.songs.length !== detail.trackCount)) throw new MusicError("invalid_response", "歌单歌曲清单不完整");
      return { ...detail, songs: detail.songs.map(song => toSong(fromSong(song))) };
    }, source);
  }
  searchPlaylists(keyword: string, ctx: RequestContext) {
    return this.read(ctx, () => musicInvoke<import("./types").Playlist[]>(ctx, "kugou_search_playlists", { keyword }), "kugou");
  }
  cached(track: Track) {
    const key = trackKey(track), value = this.urls.get(key);
    if (value?.expiresAt && value.expiresAt > Date.now()) return value;
    this.urls.delete(key);
    return undefined;
  }
  invalidate(track: Track) { this.urls.delete(trackKey(track)); }
  refreshPlayback(track: Track, ctx: RequestContext) {
    this.invalidate(track);
    this.pending.delete(trackKey(track));
    return this.resolvePlayback(track, ctx);
  }
  invalidateUrls(source?: SourceId) {
    if (!source) { this.epoch++; this.urls.clear(); this.pending.clear(); return; }
    for (const [key, resource] of this.urls) if (resource.requestedRef.source === source || resource.resolvedTrack.ref.source === source) this.urls.delete(key);
    for (const [key, pending] of this.pending) if (pending.source === source) this.pending.delete(key);
  }
  resolvePlayback(track: Track, ctx: RequestContext): Promise<PlaybackResource> {
    assertCurrent(ctx);
    const cached = this.cached(track);
    if (cached) return Promise.resolve(cached);
    const key = trackKey(track), pending = this.pending.get(key);
    if (pending?.ctx.scope === ctx.scope && pending.ctx.operationId === ctx.operationId) return pending.task;
    const epoch = this.version(track.ref.source);
    const task = this.resolve(track, ctx, epoch).then(resource => {
      try { assertCurrent(ctx); if (epoch !== this.version(track.ref.source)) throw new RequestCancelled(); }
      catch (error) { resource.release?.(); throw error; }
      if (track.ref.source !== "local") {
        resource = { ...resource, expiresAt: Date.now() + 60_000 };
        if (this.urls.size >= 64) this.urls.delete(this.urls.keys().next().value!);
        this.urls.set(key, resource);
      }
      return resource;
    }, error => {
      assertCurrent(ctx);
      if (epoch !== this.version(track.ref.source)) throw new RequestCancelled();
      throw error;
    });
    this.pending.set(key, { source: track.ref.source, ctx, task });
    const cleanup = () => { if (this.pending.get(key)?.task === task) this.pending.delete(key); };
    void task.then(cleanup, cleanup);
    return task;
  }
  private async resolve(track: Track, ctx: RequestContext, epoch: string): Promise<PlaybackResource> {
    try { return await this.adapter(track.ref.source).resolvePlayback(track, ctx); }
    catch (error) {
      assertCurrent(ctx);
      if (epoch !== this.version(track.ref.source)) throw new RequestCancelled();
      throw error;
    }
  }
}
export const musicService = new MusicService();
