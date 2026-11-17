import { invoke } from "@tauri-apps/api/core";
import { player, type Song } from "./player";
import { musicService } from "./music/service";
import { assertCurrent } from "./music/context";
import { toSong } from "./music/bridge";
import { libraryTrack, listLibrary } from "./music/library";
import { playlists } from "./music/playlists";
import type { RequestContext, SourceId } from "./music/types";
import type { ToolDef } from "./tools";

const sources = ["local", "netease", "kugou", "qqmusic"] as const;
const enumOf = (values: readonly string[]) => ({ type: "string", enum: values });
const text = { type: "string" }, number = { type: "number" }, source = enumOf(sources);
export const workbenchSettings = ["theme", "reduce_transparency", "player_dock", "music_rhythm"] as const;
const shortcuts = ["player", "quick_todo", "quick_schedule", "quick_expense", "windows_sound", "windows_display", "windows_bluetooth", "windows_network", "windows_notifications"] as const;
export type DesktopToolHost = {
  settings(): Record<string, unknown>;
  change(key: typeof workbenchSettings[number], value: string): Promise<void>;
  shortcut(name: typeof shortcuts[number]): Promise<void>;
};
const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): ToolDef =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } });
const playbackActions = ["resume", "pause", "next", "previous", "seek", "volume", "loop_all", "loop_one"] as const;
const playlistActions = ["create", "rename", "add", "remove", "delete"] as const;
export const DESKTOP_TOOLS = [
  tool("get_workbench_settings", "读取工作台主题、减少透明、播放岛和音乐律动设置"),
  tool("get_windows_audio", "读取 Windows 默认输出设备的系统音量和静音状态"),
  tool("set_windows_audio", "修改 Windows 默认输出设备的系统音量或静音。volume 为 0 到 100；muted 为布尔值；一次至少传其中一项。", { volume: number, muted: { type: "boolean" } }),
  tool("set_workbench_setting", "修改工作台设置。theme: light/dark；reduce_transparency 和 player_dock: on/off；music_rhythm: album/fixed/off", { key: enumOf(workbenchSettings), value: text }, ["key", "value"]),
  tool("open_desktop_shortcut", "打开播放器、快捷待办/日程/记账，或 Windows 声音、显示、蓝牙、网络、通知设置页", { target: enumOf(shortcuts) }, ["target"]),
  tool("search_music", "按歌曲名或歌手搜索本地/网易云/酷狗/QQ 音乐。省略 source 时搜索全部音源。播放或加入歌单前先用此工具获取选中歌曲的 source 和 song_id", { query: text, source }, ["query"]),
  tool("get_music_status", "查询实际正在播放的曲目、队列、时间、音量和循环方式"),
  tool("play_music", "播放此前由 search_music 返回的确切歌曲", { source, song_id: text }, ["source", "song_id"]),
  tool("control_music", "控制当前全局播放器。seek 的 value 是秒，volume 的 value 是 0 到 100。", { action: enumOf(playbackActions), value: number }, ["action"]),
  tool("edit_music_queue", "加入已搜索的歌曲到同音源队列，或按音源及歌曲 ID 移出队列。", { action: enumOf(["add", "remove"]), source, song_id: text }, ["action", "source", "song_id"]),
  tool("list_music_playlists", "查询本机歌单或在线平台账号的歌单", { source }, ["source"]),
  tool("get_music_playlist", "查询歌单歌曲和可播放状态，返回移除歌曲所需的 item_id", { source, playlist_id: text, offset: number }, ["source", "playlist_id"]),
  tool("play_music_playlist", "播放本机或在线歌单。混合音源按工作台现有播放队列规则处理", { source, playlist_id: text }, ["source", "playlist_id"]),
  tool("copy_online_playlist", "把在线歌单保存为可编辑的工作台歌单副本。用户要求复制时使用，填写 online source、原歌单 ID 和本地副本名称。", { source: enumOf(["netease", "kugou", "qqmusic"]), playlist_id: text, name: text }, ["source", "playlist_id", "name"]),
  tool("edit_music_playlist", "创建、改名、添加歌曲、移除歌曲或删除工作台本机歌单。可加入本地及在线歌曲。create 传 name，rename 传 playlist_id/name，add 传 playlist_id/source/song_id，remove 传 playlist_id/item_id，delete 传 playlist_id。", { action: enumOf(playlistActions), playlist_id: text, name: text, source, song_id: text, item_id: text }, ["action"]),
];
export const DESKTOP_WRITES = new Set(["set_workbench_setting", "set_windows_audio", "open_desktop_shortcut", "play_music", "control_music", "edit_music_queue", "play_music_playlist", "copy_online_playlist", "edit_music_playlist"]);
export const DESKTOP_NAMES = new Set(DESKTOP_TOOLS.map(entry => entry.function.name));

function field(args: Record<string, unknown>, key: string, limit = 160) {
  const value = args[key];
  if (typeof value !== "string" || !value.trim() || value.trim().length > limit) throw Error(`参数 ${key} 无效`);
  return value.trim();
}
function choice<T extends string>(args: Record<string, unknown>, key: string, allowed: readonly T[]): T {
  const value = field(args, key);
  if (!allowed.includes(value as T)) throw Error(`参数 ${key} 不受支持`);
  return value as T;
}
function numeric(value: unknown, max: number) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) throw Error("数值超出允许范围");
  return value;
}
const itemKey = (kind: string, id: string) => JSON.stringify([kind, id]);
const songSummary = (song: Song) => ({ source: song.source, song_id: song.id, title: song.name, artist: song.artist, album: song.album });

export async function openWindowsSetting(target: string) {
  await invoke("open_windows_setting", { target });
}

export function desktopPreview(name: string, args: Record<string, unknown>, cache: Map<string, Song>) {
  const song = typeof args.source === "string" && typeof args.song_id === "string" ? cache.get(itemKey(args.source, args.song_id)) : undefined;
  const subject = song ? `${song.name} · ${song.artist}` : args.song_id ?? args.playlist_id ?? "";
  const description = DESKTOP_TOOLS.find(entry => entry.function.name === name)?.function.description.split("。")[0] ?? name;
  switch (name) {
    case "play_music": return `播放《${subject}》`;
    case "set_windows_audio": return `Windows 系统音量${typeof args.volume === "number" ? `设为 ${args.volume}%` : ""}${typeof args.muted === "boolean" ? (args.muted ? " · 静音" : " · 取消静音") : ""}`;
    case "control_music": {
      const labels: Record<string, string> = { resume: "继续播放", pause: "暂停音乐", next: "下一首", previous: "上一首", seek: "跳转到秒数", volume: "设置播放器音量百分比", loop_all: "列表循环", loop_one: "单曲循环" };
      return `${labels[String(args.action)] ?? description}${typeof args.value === "number" ? ` ${args.value}` : ""}`;
    }
    default: {
      return [description, args.key, args.value, args.target, args.name, args.action, subject]
        .filter(value => typeof value === "string" && value).join(" · ").slice(0, 350);
    }
  }
}

export async function runDesktopTool(host: DesktopToolHost, cache: Map<string, Song>, ctx: RequestContext, name: string, args: Record<string, unknown>) {
  const check = () => assertCurrent(ctx);
  const kind = () => choice<SourceId>(args, "source", sources);
  const selected = () => {
    const song = cache.get(itemKey(kind(), field(args, "song_id")));
    if (!song) throw Error("请先搜索并选择该歌曲");
    return song;
  };
  const playlistItems = async (platform: SourceId, id: string) => {
    if (platform === "local") {
      const items = await playlists.items(id, ctx);
      return { items, complete: true, total: items.length };
    }
    const detail = await musicService.playlistDetail(id, ctx, platform);
    const items = detail.songs.map((song, index) => ({ id: String(index), song, valid: true }));
    return { items, complete: detail.complete !== false, total: detail.trackCount };
  };
  const playbackStatus = () => ({
    state: player.loading ? "正在加载" : player.playing ? "播放中" : player.song ? "已暂停" : "未选曲",
    song: player.displaySong && songSummary(player.displaySong), position: player.cur, duration: player.dur,
    volume: Math.round(player.volume * 100), loop: player.mode, queue_size: player.queue.length,
    upcoming: player.queue.slice(Math.max(0, player.index + 1), player.index + 9).map(songSummary),
  });
  const verifyPlaying = () => {
    if (!player.playing) throw Error(player.error || "播放器未能开始播放");
    return playbackStatus();
  };
  check();
  switch (name) {
    case "get_workbench_settings": return host.settings();
    case "get_windows_audio": return invoke("windows_audio");
    case "set_windows_audio": {
      if (args.volume === undefined && typeof args.muted !== "boolean") throw Error("请指定系统音量或静音状态");
      if (args.muted !== undefined && typeof args.muted !== "boolean") throw Error("静音状态无效");
      const volume = args.volume === undefined ? undefined : numeric(args.volume, 100);
      return invoke("windows_audio", { volume, muted: args.muted });
    }
    case "set_workbench_setting": {
      const key = choice(args, "key", workbenchSettings);
      const allowed = key === "theme" ? ["light", "dark"] : key === "music_rhythm" ? ["album", "fixed", "off"] : ["on", "off"];
      const value = choice(args, "value", allowed);
      await host.change(key, value);
      return { saved: true, key, value };
    }
    case "open_desktop_shortcut": {
      const target = choice(args, "target", shortcuts);
      await host.shortcut(target);
      return { opened: target };
    }
    case "search_music": {
      const query = field(args, "query");
      const requested = args.source === undefined ? sources : [kind()];
      const matches = await Promise.allSettled(requested.map(async platform => {
        if (platform !== "local") return (await musicService.search(platform, query, ctx)).items.slice(0, 6).map(toSong);
        const { tracks } = await listLibrary();
        const words = query.toLowerCase().split(/\s+/);
        return tracks.filter(track => track.availability === "available" && words.every(word =>
          `${track.title} ${track.artists.join(" ")} ${track.album ?? ""}`.toLowerCase().includes(word),
        )).slice(0, 8).map(track => toSong(libraryTrack(track)));
      }));
      check();
      const songs = matches.flatMap(match => match.status === "fulfilled" ? match.value : []);
      for (const song of songs) cache.set(itemKey(song.source, song.id), song);
      while (cache.size > 120) { const oldest = cache.keys().next(); if (oldest.done) break; cache.delete(oldest.value); }
      return { songs: songs.map(songSummary), unavailable_sources: requested.filter((_, index) => matches[index].status === "rejected") };
    }
    case "get_music_status": return playbackStatus();
    case "play_music": {
      const song = selected();
      await player.setQueue([song], 0);
      check();
      return verifyPlaying();
    }
    case "control_music": {
      const action = choice(args, "action", playbackActions);
      if (action === "volume") player.setVolume(numeric(args.value, 100) / 100);
      else if (action === "loop_all" || action === "loop_one") {
        if (player.mode !== (action === "loop_all" ? "all" : "one")) player.toggleMode();
      } else {
        if (!player.song) throw Error("尚未选择歌曲");
        if (action === "pause") {
          if (player.playing || player.loading) player.toggle();
        } else if (action === "seek") {
          if (player.dur <= 0) throw Error("歌曲时长尚未就绪");
          player.seek(numeric(args.value, player.dur));
        } else {
          if (action === "resume") await player.playFrom(player.cur);
          else await player.playAt((player.index + (action === "next" ? 1 : -1) + player.queue.length) % player.queue.length, true);
          check();
          return verifyPlaying();
        }
      }
      return playbackStatus();
    }
    case "edit_music_queue": {
      const action = choice(args, "action", ["add", "remove"]);
      const platform = kind(), id = field(args, "song_id");
      const index = player.queueFor(platform).findIndex(song => song.id === id);
      if (action === "add" && index < 0) player.addToQueue(selected());
      if (action === "remove" && index >= 0) player.removeFromQueue(index, platform);
      return { source: platform, queue_size: player.queueFor(platform).length, changed: action === "add" ? index < 0 : index >= 0 };
    }
    case "list_music_playlists": {
      const platform = kind();
      const list = platform === "local" ? await playlists.list(ctx) : await musicService.playlists(platform, ctx);
      return list.slice(0, 50).map(item => ({ id: item.id, name: item.name, count: "track_count" in item ? item.track_count : item.trackCount }));
    }
    case "get_music_playlist":
    case "play_music_playlist":
    case "copy_online_playlist": {
      const platform = kind(), id = field(args, "playlist_id");
      if (name === "copy_online_playlist" && platform === "local") throw Error("请选择在线来源的歌单");
      const { items, complete, total } = await playlistItems(platform, id);
      check();
      if (name === "get_music_playlist") {
        const start = Math.floor(numeric(args.offset ?? 0, items.length));
        return { total, complete, items: items.slice(start, start + 25).map(item => ({ ...songSummary(item.song), valid: item.valid, item_id: platform === "local" ? item.id : undefined })) };
      }
      const songs = items.filter(item => item.valid).map(item => item.song);
      if (!songs.length) throw Error("歌单里没有可播放的歌曲");
      if (name === "copy_online_playlist") {
        if (!complete) throw Error(`平台只返回 ${items.length}/${total} 首，未保存不完整的副本`);
        const committed = await playlists.add(null, songs, field(args, "name", 80));
        if (!committed.persisted) throw Error("后端未确认歌单保存");
        window.dispatchEvent(new Event("wb-playlists-changed"));
        return committed;
      }
      await player.setQueue(songs, 0);
      check();
      return { ...verifyPlaying(), selected: songs.length, total, complete, cross_source_queued_separately: new Set(songs.map(song => song.source)).size > 1 };
    }
    case "edit_music_playlist": {
      const action = choice(args, "action", playlistActions);
      const id = action === "create" ? null : field(args, "playlist_id");
      let result: unknown;
      if (action === "create" || action === "rename") result = { id: await playlists.save(id, field(args, "name", 80)) };
      else if (action === "add" && id) result = await playlists.add(id, [selected()]);
      else if (action === "remove" && id) { await playlists.remove(id, field(args, "item_id")); result = { removed: true }; }
      else if (id) { await playlists.delete(id); result = { deleted: true }; }
      window.dispatchEvent(new Event("wb-playlists-changed"));
      return result;
    }
    default: throw Error("此工具不可用");
  }
}
