import { RequestCancelled } from "../requests";
import { assertCurrent } from "./context";
import { trackKey } from "./bridge";
import { MusicError } from "./errors";
import { netease } from "./adapters/netease";
import { kugou } from "./adapters/kugou";
import { local } from "./adapters/local";
import type { MusicSourceAdapter, PlaybackResource, RequestContext, SourceId, Track } from "./types";

const normalize = (text: string) => text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, "").trim();
export function fallbackMatch(wanted: Track, candidate: Track): boolean {
  return !!normalize(wanted.title) && normalize(wanted.title) === normalize(candidate.title)
    && wanted.artists.some(a => candidate.artists.some(b => normalize(a) === normalize(b)));
}
export class MusicService {
  private sources: Map<SourceId, MusicSourceAdapter>;
  private urls = new Map<string, PlaybackResource>();
  private pending = new Map<string, { ctx: RequestContext; task: Promise<PlaybackResource> }>();
  private epoch = 0;
  private accountListeners = new Set<() => void>();
  private accountEpochs = new Map<SourceId, number>();
  constructor(adapters: MusicSourceAdapter[] = [netease, kugou, local]) {
    this.sources = new Map(adapters.map(adapter => [adapter.id, adapter]));
  }
  adapter(id: SourceId) {
    const adapter = this.sources.get(id);
    if (!adapter) throw new MusicError("unsupported", "未知音源");
    return adapter;
  }
  private async read<T>(ctx: RequestContext, task: () => Promise<T>): Promise<T> {
    assertCurrent(ctx);
    const epoch = this.epoch;
    try {
      const value = await task();
      assertCurrent(ctx);
      if (epoch !== this.epoch) throw new RequestCancelled();
      return value;
    } catch (error) {
      assertCurrent(ctx);
      if (epoch !== this.epoch) throw new RequestCancelled();
      throw error;
    }
  }
  search(id: SourceId, query: string, ctx: RequestContext) {
    return this.read(ctx, () => this.adapter(id).search(query, ctx));
  }
  lyrics(track: Track, ctx: RequestContext) {
    return this.read(ctx, () => this.adapter(track.ref.source).lyrics(track.ref, ctx));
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
  private accountCommitted(id: SourceId) {
    this.accountEpochs.set(id, (this.accountEpochs.get(id) ?? 0) + 1);
    this.invalidateUrls();
    // Successful disk commits must invalidate even after the initiating UI unmounts.
    this.accountListeners.forEach(listener => listener());
  }
  async clearAccount(id: SourceId) {
    await this.adapter(id).clearAccount();
    this.accountCommitted(id);
  }
  onAccountChanged(listener: () => void) { this.accountListeners.add(listener); return () => { this.accountListeners.delete(listener); }; }
  playlists(id: SourceId, ctx: RequestContext) {
    const api = this.adapter(id).playlists;
    if (!api) return Promise.reject(new MusicError("unsupported", "该音源暂不支持歌单"));
    return this.read(ctx, () => api.list(ctx));
  }
  playlistTracks(id: SourceId, pid: string, ctx: RequestContext) {
    const api = this.adapter(id).playlists;
    if (!api) return Promise.reject(new MusicError("unsupported", "该音源暂不支持歌单"));
    return this.read(ctx, () => api.tracks(pid, ctx));
  }
  cached(track: Track) {
    const key = trackKey(track), value = this.urls.get(key);
    if (value?.expiresAt && value.expiresAt > Date.now()) return value;
    this.urls.delete(key);
    return undefined;
  }
  invalidate(track: Track) { this.urls.delete(trackKey(track)); }
  invalidateUrls() { this.epoch++; this.urls.clear(); this.pending.clear(); }
  resolvePlayback(track: Track, ctx: RequestContext): Promise<PlaybackResource> {
    assertCurrent(ctx);
    const cached = this.cached(track);
    if (cached) return Promise.resolve(cached);
    const key = trackKey(track), pending = this.pending.get(key);
    if (pending?.ctx.scope === ctx.scope && pending.ctx.operationId === ctx.operationId) return pending.task;
    const epoch = this.epoch;
    const task = this.resolve(track, ctx, epoch).then(resource => {
      assertCurrent(ctx);
      if (epoch !== this.epoch) throw new RequestCancelled();
      if (track.ref.source !== "local") {
        resource = { ...resource, expiresAt: Date.now() + 60_000 };
        if (this.urls.size >= 64) this.urls.delete(this.urls.keys().next().value!);
        this.urls.set(key, resource);
      }
      return resource;
    }, error => {
      assertCurrent(ctx);
      if (epoch !== this.epoch) throw new RequestCancelled();
      throw error;
    });
    this.pending.set(key, { ctx, task });
    const cleanup = () => { if (this.pending.get(key)?.task === task) this.pending.delete(key); };
    void task.then(cleanup, cleanup);
    return task;
  }
  private async resolve(track: Track, ctx: RequestContext, epoch: number): Promise<PlaybackResource> {
    try { return await this.adapter(track.ref.source).resolvePlayback(track, ctx); }
    catch (error) {
      assertCurrent(ctx);
      if (epoch !== this.epoch) throw new RequestCancelled();
      if (track.ref.source !== "kugou" || error instanceof RequestCancelled) throw error;
      const candidates = await this.search("netease", `${track.title} ${track.artists.join(" ")}`.trim(), ctx);
      const hit = candidates.items.find(candidate => fallbackMatch(track, candidate));
      if (!hit) throw error;
      const result = await this.adapter("netease").resolvePlayback(hit, ctx);
      return { ...result, requestedRef: track.ref, notice: "酷狗直链不可用，已自动切换网易云播放" };
    }
  }
}
export const musicService = new MusicService();
