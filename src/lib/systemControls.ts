import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { PlayerEngine } from "./player";
import { isMacOS } from "./platform";

type Player = Pick<PlayerEngine, "playing" | "loading" | "song" | "queue" | "sub" | "toggle" | "prev" | "next">;
type MediaPlayer = Player & Partial<Pick<PlayerEngine, "displaySong" | "coverUrl">>;
interface Snapshot { playing: boolean; loading: boolean; hasSong: boolean; hasQueue: boolean }
interface Control { session: string; sequence: number; action: "toggle" | "play" | "pause" | "previous" | "next" }
const mediaActions = ["play", "pause", "previoustrack", "nexttrack"] as const;

// Keep IPC ordering across StrictMode remounts and module replacements. An old
// disconnect must not overtake a new connect, nor can an old connect land late.
const registryKey = Symbol.for("personal-workbench.system-controls");
interface Registry { tail: Promise<void>; owner?: SystemControls }
const globalRegistry = globalThis as typeof globalThis & { [registryKey]?: Registry };
const registry = globalRegistry[registryKey] ??= { tail: Promise.resolve() };
const moduleOwners = new Set<SystemControls>();
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const task = registry.tail.then(work);
  registry.tail = task.then(() => {}, () => {});
  return task;
}

function snapshot(player: Player): Snapshot {
  return { playing: player.playing, loading: player.loading, hasSong: !!player.song, hasQueue: player.queue.length > 0 };
}
function same(a: Snapshot | undefined, b: Snapshot): boolean {
  return !!a && a.playing === b.playing && a.loading === b.loading && a.hasSong === b.hasSong && a.hasQueue === b.hasQueue;
}

/** A listener/subscriber only: never constructs or disposes an Audio/player. */
export class SystemControls {
  readonly session = crypto.randomUUID();
  readonly ready: Promise<void>;
  private disposed = false;
  private connected = false;
  private unlisten?: UnlistenFn;
  private unsubscribe?: () => void;
  private lastSnapshot?: Snapshot;
  private lastCommand = 0;
  private version = 0;
  private syncQueued = false;
  private lastMedia = "";
  private mediaVersion = 0;
  private readonly webMedia = isMacOS() ? navigator.mediaSession : undefined;

  constructor(private player: MediaPlayer, private onError: (message: string) => void) {
    registry.owner?.dispose();
    registry.owner = this;
    moduleOwners.add(this);
    this.ready = this.start().catch(error => {
      if (!this.disposed) { this.onError("系统播放器控制初始化失败：" + String(error)); this.dispose(); }
    });
  }

  private async start() {
    const unlisten = await listen<Control>("system-player-control", event => this.control(event.payload));
    if (this.disposed) { unlisten(); return; }
    this.unlisten = unlisten;
    this.unsubscribe = this.player.sub(() => { this.publish(); this.publishMedia(); });
    await enqueue(async () => {
      if (this.disposed) return;
      this.lastSnapshot = snapshot(this.player);
      const errors = await invoke<string[]>("system_player_connect", { session: this.session, snapshot: this.lastSnapshot });
      if (this.disposed) return;
      this.connected = true;
      if (errors.length) this.onError(errors.join("；"));
      this.bindWebMedia();
      this.publish(); // Catch player changes during the ready handshake.
      this.publishMedia();
    });
  }

  private control(event: Control) {
    if (this.disposed || event.session !== this.session || !Number.isSafeInteger(event.sequence)
      || event.sequence <= this.lastCommand || !["toggle", "play", "pause", "previous", "next"].includes(event.action)) return;
    this.lastCommand = event.sequence;
    if (event.action === "toggle") this.player.toggle();
    else if (event.action === "play") { if (!this.player.playing && !this.player.loading) this.player.toggle(); }
    else if (event.action === "pause") { if (this.player.playing || this.player.loading) this.player.toggle(); }
    else if (event.action === "previous") this.player.prev();
    else this.player.next();
  }

  private publishMedia() {
    if (this.disposed || !this.connected) return;
    const song = this.player.displaySong ?? this.player.song;
    if (this.webMedia) {
      const playback = !song ? "none" : this.player.playing ? "playing" : "paused";
      if (this.webMedia.playbackState !== playback) this.webMedia.playbackState = playback;
      const cover = this.player.coverUrl || song?.pic;
      const value = JSON.stringify([song?.name, song?.artist, song?.album, cover]);
      if (value !== this.lastMedia) {
        this.lastMedia = value;
        this.webMedia.metadata = song?.name && typeof MediaMetadata === "function" ? new MediaMetadata({
          title: song.name, artist: song.artist, album: song.album,
          artwork: cover ? [{ src: cover }] : [],
        }) : null;
      }
      return;
    }
    const metadata = song?.id?.trim() && song.name?.trim() ? { source: song.source, id: song.id, title: song.name, artist: song.artist??'', album: song.album??'',
      coverUrl: song.source === "local" ? null : this.player.coverUrl || song.pic || null } : null;
    // Local URLs are intentionally excluded: Rust resolves the database track ID.
    const value = JSON.stringify([metadata, this.player.coverUrl ?? ""]);
    if (value === this.lastMedia) return;
    this.lastMedia = value;
    const version = ++this.mediaVersion;
    void enqueue(async () => {
      if (!this.disposed) await invoke("system_media_metadata", { session: this.session, version, metadata });
    }).catch(() => { if (!this.disposed && import.meta.env.DEV) console.warn('[system-media] metadata sync failed; playback continues'); });
  }

  private bindWebMedia() {
    const actions = [
      () => { if (!this.player.playing && !this.player.loading) this.player.toggle(); },
      () => { if (this.player.playing || this.player.loading) this.player.toggle(); },
      () => this.player.prev(),
      () => this.player.next(),
    ];
    for (const [index, action] of mediaActions.entries()) {
      try { this.webMedia?.setActionHandler(action, () => { if (!this.disposed) actions[index](); }); }
      catch { /* Media Session actions depend on the WebKit version. */ }
    }
  }

  private publish() {
    if (this.disposed || !this.connected || this.syncQueued || same(this.lastSnapshot, snapshot(this.player))) return;
    this.syncQueued = true;
    void enqueue(async () => {
      this.syncQueued = false;
      if (this.disposed) return;
      const value = snapshot(this.player);
      if (same(this.lastSnapshot, value)) return;
      // Remember the value before awaiting; changes in flight enqueue a successor.
      const previous = this.lastSnapshot;
      this.lastSnapshot = value;
      try {
        await invoke("system_player_sync", { session: this.session, version: ++this.version, snapshot: value });
      } catch (error) {
        this.lastSnapshot = previous;
        throw error;
      }
    }).catch(error => { if (!this.disposed) this.onError("系统播放状态同步失败：" + String(error)); });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unlisten?.(); this.unlisten = undefined;
    this.unsubscribe?.(); this.unsubscribe = undefined;
    if (this.connected && this.webMedia) {
      for (const action of mediaActions) {
        try { this.webMedia.setActionHandler(action, null); } catch { /* Action unavailable. */ }
      }
      this.webMedia.metadata = null;
      this.webMedia.playbackState = "none";
    }
    void enqueue(async () => { await invoke("system_player_disconnect", { session: this.session }); })
      .catch(error => console.error("系统播放器控制清理失败", error));
    if (registry.owner === this) delete registry.owner;
    moduleOwners.delete(this);
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => { for (const owner of moduleOwners) owner.dispose(); });
}
