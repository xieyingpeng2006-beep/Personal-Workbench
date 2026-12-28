import { orderedPlaylist } from "./music/playlistOrder";
import { indexLibraryTrack, libraryQuery, musicSearchKey, playbackMatches } from "./music/librarySearch";
import { invoke } from "@tauri-apps/api/core";
import { launchCatalogApp, loadApps } from "./apps";
import type { TaskPlan } from "./taskplan";
import { fmtTime, player, type Song } from "./player";
import { musicService } from "./music/service";
import { assertCurrent } from "./music/context";
import { toSong } from "./music/bridge";
import { libraryTrack, listLibrary, type LibraryTrack } from "./music/library";
import { playlists } from "./music/playlists";
import type { RequestContext, SourceId } from "./music/types";
import type { ToolDef } from "./tools";
import type { ToolCallRaw } from "./agentStream";
import type { LocalPlaybackRequest, QueuePlacement } from "./localAgent";

export const playbackSources = ["local", "netease", "kugou", "qqmusic"] as const;
export const musicSourceName: Record<SourceId, string> = { local: "本地曲库", netease: "网易云", kugou: "酷狗", qqmusic: "QQ音乐" };
const enumOf = (values: readonly string[]) => ({ type: "string", enum: values });
const text = { type: "string" }, number = { type: "number" }, source = enumOf(playbackSources);
export const workbenchSettings = ["theme", "reduce_transparency", "player_dock", "music_rhythm"] as const;
const shortcuts = ["player", "quick_todo", "quick_schedule", "quick_expense", "windows_sound", "windows_display", "windows_bluetooth", "windows_network", "windows_notifications"] as const;
const shortcutLabels: Record<typeof shortcuts[number], string> = { player: "播放器", quick_todo: "快捷待办", quick_schedule: "快捷日程", quick_expense: "快捷记账", windows_sound: "声音设置", windows_display: "显示设置", windows_bluetooth: "蓝牙设置", windows_network: "网络设置", windows_notifications: "通知设置" };
const settingLabels: Record<typeof workbenchSettings[number], string> = { theme: "主题", reduce_transparency: "减少透明效果", player_dock: "播放岛", music_rhythm: "音乐律动" };
const settingValues: Record<string, string> = { dark: "深色", light: "浅色", on: "开启", off: "关闭", fixed: "固定配色", album: "跟随封面" };
export type DesktopToolHost = {
  plan?(): TaskPlan;
  settings(): Record<string, unknown>;
  change(key: typeof workbenchSettings[number], value: string): Promise<void>;
  shortcut(name: typeof shortcuts[number]): Promise<void>;
};
const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): ToolDef =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } });
const playbackActions = ["resume", "pause", "next", "previous", "seek", "volume", "loop_all", "loop_one"] as const;
const queueActions = ["add", "next", "insert", "remove"] as const;
const playlistActions = ["create", "rename", "add", "remove", "delete"] as const;
export const DESKTOP_TOOLS = [
  tool("list_music_sources", "查询点歌可选的平台和默认音源。"),
  tool("query_task_plan", "读取当前已连接的 Markdown 任务计划的进度和任务，支持标题或分组关键词。", { keyword: text }),
  tool("search_apps", "查询工作台应用目录，按名称或分类查找，可只列常用应用。", { keyword: text, favorites: { type: "boolean" } }),
  tool("open_catalog_app", "按准确名称打开工作台应用目录里已登记的应用。同名时须指定分类。", { name: text, category: text }, ["name"]),
  tool("get_workbench_settings", "读取工作台主题、减少透明、播放岛和音乐律动设置"),
  tool("get_windows_audio", "读取默认输出设备的系统音量和静音状态"),
  tool("set_windows_audio", "修改默认输出设备的系统音量或静音。volume 为 0 到 100；muted 为布尔值；一次至少传其中一项。", { volume: number, muted: { type: "boolean" } }),
  tool("set_workbench_setting", "修改工作台设置。theme: light/dark；reduce_transparency 和 player_dock: on/off；music_rhythm: album/fixed/off", { key: enumOf(workbenchSettings), value: text }, ["key", "value"]),
  tool("open_desktop_shortcut", "打开播放器、快捷待办/日程/记账，或系统声音、显示、蓝牙、网络、通知设置页", { target: enumOf(shortcuts) }, ["target"]),
  tool("search_music", "按歌名、歌手或专辑搜索。播放或加入歌单前先取得歌曲的 source 和 song_id。field 仅用于本地曲库。", { query: text, source, field: enumOf(["artist", "album", "title"]) }, ["query"]),
  tool("get_music_status", "查询当前歌曲、进度、音量、循环和后续歌曲。view=queue 列出队列前 25 首。", { view: enumOf(["status", "queue"]) }),
  tool("play_music", "播放此前搜索到的歌曲。一次指定多首时用同音源的 song_ids 按顺序建立一个队列，从第一首播放。单首可传 song_id。", {
    source, song_id: text, song_ids: { type: "array", items: text, minItems: 1, maxItems: 12 },
  }, ["source"]),
  tool("control_music", "控制当前全局播放器。seek 的 value 是秒，volume 的 value 是 0 到 100。", { action: enumOf(playbackActions), value: number }, ["action"]),
  tool("edit_music_queue", "修改当前播放队列，可插入其他音源。保留其他曲目。add 排到队尾，next 排为下一首，insert 按 position 插入（从 1 开始），remove 移出。插入后立即播放该曲时传 play_now=true。", {
    action: enumOf(queueActions), source, song_id: text, position: { type: "integer", minimum: 1 }, play_now: { type: "boolean" },
  }, ["action", "source", "song_id"]),
  tool("list_music_playlists", "查询本机或指定平台的歌单。本机 combined=true 查综合歌单，false 查本地歌单，省略查全部。", { source, combined: { type: "boolean" }, offset: number }, ["source"]),
  tool("get_music_playlist", "查询歌单曲目和 item_id。可传选择的 playlist_id，或传准确的 playlist_name。", { source, playlist_id: text, playlist_name: text, offset: number }, ["source"]),
  tool("play_music_playlist", "按原始顺序播放歌单。传 playlist_id 或准确的 playlist_name。", { source, playlist_id: text, playlist_name: text }, ["source"]),
  tool("copy_online_playlist", "把在线歌单保存为可编辑的工作台歌单副本。用户要求复制时使用，填写 online source、原歌单 ID 和本地副本名称。", { source: enumOf(["netease", "kugou", "qqmusic"]), playlist_id: text, name: text }, ["source", "playlist_id", "name"]),
  tool("edit_music_playlist", "管理工作台歌单。create 传 name，创建综合歌单加 combined=true。rename 传 playlist_id/name，add 传 playlist_id/source/song_id，remove 传 playlist_id/item_id，delete 传 playlist_id。", { action: enumOf(playlistActions), playlist_id: text, name: text, combined: { type: "boolean" }, source, song_id: text, item_id: text }, ["action"]),
];
export const DESKTOP_WRITES = new Set(["open_catalog_app", "set_workbench_setting", "set_windows_audio", "open_desktop_shortcut", "play_music", "control_music", "edit_music_queue", "play_music_playlist", "copy_online_playlist", "edit_music_playlist"]);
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

function rememberSongs(cache: Map<string, Song>, songs: Song[]) {
  for (const song of songs) cache.set(itemKey(song.source, song.id), song);
  while (cache.size > 120) { const oldest = cache.keys().next(); if (oldest.done) break; cache.delete(oldest.value); }
}

export type LocalPlaybackChoice = Pick<Song, "id" | "name" | "artist" | "album" | "durationMs"> & { fileName?: string; placement?: QueuePlacement; playNow?: boolean; source?: SourceId };

function localPlaybackSong(track: LibraryTrack): Song & { fileName?: string } {
  return { ...toSong(libraryTrack(track)), fileName: track.canonical_path?.split(/[\\/]/u).pop() };
}

export async function findMusicPlaybacks(requests: LocalPlaybackRequest[], ctx: RequestContext): Promise<(Song & { fileName?: string })[][]> {
  const local = requests.some(request => !request.source || request.source === "local") ? await listLibrary() : undefined;
  return Promise.all(requests.map(async request => {
    if (!request.source || request.source === "local") {
      return playbackMatches(local!.tracks, request.title, request.artist).slice(0, 5).map(localPlaybackSong);
    }
    const source = request.source;
    const title = musicSearchKey(request.title);
    const artist = request.artist && musicSearchKey(request.artist);
    const matches = (entries: Awaited<ReturnType<typeof musicService.search>>["items"]) => entries.filter(track =>
      musicSearchKey(track.title) === title && (!artist || track.artists.some(name => musicSearchKey(name).includes(artist))));
    const query = [request.artist, request.title].filter(Boolean).join(" ");
    let found = matches((await musicService.search(source, query, ctx)).items);
    if (!found.length && request.artist) found = matches((await musicService.search(source, request.title, ctx)).items);
    return found.slice(0, 5).map(toSong);
  }));
}

export async function readLocalPlayback(id: string) {
  const { tracks } = await listLibrary();
  const track = tracks.find(item => item.id === id && item.availability === "available");
  return track && localPlaybackSong(track);
}

export async function resolvePlaybackChoice(cache: Map<string, Song>, choice: LocalPlaybackChoice, ctx: RequestContext) {
  if (!choice.source || choice.source === "local") return readLocalPlayback(choice.id);
  const cached = cachedPlayback(cache, choice.source, choice.id);
  if (cached) return cached;
  const queries = new Set([choice.name, [choice.artist, choice.name].filter(Boolean).join(" ")]);
  for (const query of queries) {
    const page = await musicService.search(choice.source, query, ctx);
    const track = page.items.map(toSong).find(song => song.id === choice.id && song.source === choice.source);
    if (track) return track;
  }
}

export function registerPlayback(cache: Map<string, Song>, song: Song) {
  rememberSongs(cache, [song]);
  return { source: song.source, song_id: song.id };
}

export function cachedPlayback(cache: Map<string, Song>, source: SourceId, id: string) {
  return cache.get(itemKey(source, id));
}

export async function openWindowsSetting(target: string) {
  await invoke("open_windows_setting", { target });
}

function playbackIds(args: Record<string, unknown>): string[] {
  if (args.song_ids === undefined) return [field(args, "song_id")];
  if (args.song_id !== undefined || !Array.isArray(args.song_ids) || !args.song_ids.length || args.song_ids.length > 12) {
    throw Error("请传入一个歌曲 ID，或按顺序传入 1–12 个歌曲 ID");
  }
  return args.song_ids.map(id => field({ id }, "id"));
}

export function combinePlaybackCalls(calls: ToolCallRaw[], canCombine: boolean): ToolCallRaw[] {
  const plays = calls.filter(call => call.function.name === "play_music");
  if (plays.length < 2) return calls;
  if (!canCombine || plays.length !== calls.length) throw Error("请把多首点歌合成一个队列，或分别发送其他操作。");
  const parsed = plays.map(call => JSON.parse(call.function.arguments || "{}") as Record<string, unknown>);
  const source = choice(parsed[0], "source", playbackSources);
  if (parsed.some(args => args.source !== source)) throw Error("不同音源使用独立播放队列，请指定同一音源的歌曲。");
  const args = { source, song_ids: parsed.flatMap(playbackIds) };
  playbackIds(args);
  return [{ ...plays[0], function: { name: "play_music", arguments: JSON.stringify(args) } }];
}

const trackLabel = (song: { title: string; artist: string }) => "《" + song.title + "》" + (song.artist ? " · " + song.artist.replace(/\s*\/\s*/gu, "、") : "");

export function desktopPreview(name: string, args: Record<string, unknown>, cache: Map<string, Song>) {
  const song = typeof args.source === "string" && typeof args.song_id === "string" ? cache.get(itemKey(args.source, args.song_id)) : undefined;
  const subject = song ? `${song.name} · ${song.artist}` : args.song_id ?? args.playlist_id ?? "";
  const description = DESKTOP_TOOLS.find(entry => entry.function.name === name)?.function.description.split("。")[0] ?? name;
  switch (name) {
    case "open_desktop_shortcut": return "打开" + (shortcutLabels[args.target as typeof shortcuts[number]] ?? "未知快捷入口");
    case "set_workbench_setting": return (settingLabels[args.key as typeof workbenchSettings[number]] ?? "未知设置") + "设为" + (settingValues[String(args.value)] ?? String(args.value));
    case "open_catalog_app": return "打开工作台应用「" + args.name + "」" + (args.category ? " · " + args.category : "");
    case "play_music_playlist": return "播放歌单《" + (args.playlist_name ?? args.playlist_id) + "》" + (args.source && args.source !== "local" ? "（" + musicSourceName[args.source as SourceId] + "）" : "");
    case "edit_music_playlist":
      if (args.action === "create") return "创建" + (args.combined === true ? "综合" : "本地") + "歌单《" + args.name + "》";
      return [description, args.action, args.playlist_id, args.name, song?.name ?? args.song_id ?? args.item_id].filter(Boolean).join(" · ");
    case "play_music": {
      const channel = args.source && args.source !== "local" ? "（" + musicSourceName[args.source as SourceId] + "）" : "";
      if (args.song_ids === undefined) return "播放《" + subject + "》" + channel;
      return "按顺序播放 " + playbackIds(args).map(id => {
        const track = typeof args.source === "string" ? cache.get(itemKey(args.source, id)) : undefined;
        return track ? trackLabel(songSummary(track)) : id;
      }).join(" → ");
    }
    case "set_windows_audio": return `系统音量${typeof args.volume === "number" ? `设为 ${args.volume}%` : ""}${typeof args.muted === "boolean" ? (args.muted ? " · 静音" : " · 取消静音") : ""}`;
    case "edit_music_queue": {
      const prefix = args.action === "insert" ? "插入播放队列第 " + args.position + " 首"
        : args.action === "next" ? "下一首播放" : args.action === "add" ? "加入队尾" : "移出队列";
      return prefix + "《" + subject + "》" + (args.source && args.source !== "local" ? "（" + musicSourceName[args.source as SourceId] + "）" : "") + (args.play_now === true ? "并立即播放" : "");
    }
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

export async function runDesktopTool(host: DesktopToolHost, cache: Map<string, Song>, ctx: RequestContext, name: string, args: Record<string, unknown>, offline = false) {
  const check = () => assertCurrent(ctx);
  const kind = () => choice<SourceId>(args, "source", playbackSources);
  const selected = (id = field(args, "song_id")) => {
    const song = cache.get(itemKey(kind(), id));
    if (!song) throw Error("请先搜索并选择该歌曲");
    return song;
  };
  const playlistItems = async (platform: SourceId, id: string) => {
    if (platform === "local") {
      const items = orderedPlaylist(await playlists.items(id, ctx), id);
      return { items, complete: true, total: items.length };
    }
    const detail = await musicService.playlistDetail(id, ctx, platform);
    const items = detail.songs.map((song, index) => ({ id: String(index), song, valid: true }));
    return { items, complete: detail.complete !== false, total: detail.trackCount };
  };
  const playlistList = async (platform: SourceId) => {
    if (platform === "local") return (await playlists.list(ctx)).map(item => ({ id: item.id, name: item.name, count: item.track_count, combined: !!item.combined }));
    return (await musicService.playlists(platform, ctx)).map(item => ({ id: item.id, name: item.name, count: item.trackCount, combined: false }));
  };
  const playbackStatus = () => ({
    state: player.loading ? "正在加载" : player.playing ? "播放中" : player.song ? "已暂停" : "未选曲",
    song: player.displaySong && songSummary(player.displaySong), position: player.cur, duration: player.dur,
    volume: Math.round(player.volume * 100), loop: player.mode, queue_size: player.queue.length,
    upcoming: player.queue.slice(Math.max(0, player.index + 1), player.index + 9).map(songSummary),
  });
  const verifyPlaying = (expected?: Song) => {
    if (!player.playing) throw Error(player.error || "播放器未能开始播放");
    if (expected && (player.song?.id !== expected.id || player.song.source !== expected.source)) throw Error("播放器已切换到其他歌曲。");
    return playbackStatus();
  };
  check();
  switch (name) {
    case "list_music_sources": return playbackSources.map(id => ({ source: id, name: musicSourceName[id], default: id === "local" }));
    case "query_task_plan": {
      const plan = host.plan?.();
      if (!plan) throw Error("请先在任务计划页连接计划文件。");
      const key = String(args.keyword ?? "").trim().toLowerCase();
      const matches = plan.tasks.filter(task => [task.text, task.section].some(value => value.toLowerCase().includes(key)));
      return { total: plan.tasks.length, completed: plan.tasks.filter(task => task.checked).length, matches: matches.length,
        tasks: matches.slice(0, 25).map(({ text, section, checked }) => ({ text, section, checked })) };
    }
    case "search_apps": {
      const key = String(args.keyword ?? "").trim().toLowerCase();
      const apps = loadApps().filter(app => (!args.favorites || app.star) && [app.name, app.category].some(value => value.toLowerCase().includes(key)));
      return { total: apps.length, apps: apps.slice(0, 40).map(({ name, category }) => ({ name, category })) };
    }
    case "open_catalog_app": {
      const label = field(args, "name");
      const matches = loadApps().filter(app => app.name.toLowerCase() === label.toLowerCase() && (!args.category || app.category === args.category));
      if (matches.length !== 1) throw Error(matches.length ? "应用名称重复，请先查询应用目录并指定分类。" : "应用目录里没有找到「" + label + "」。");
      if (offline && /^https?:\/\//i.test(matches[0].target)) throw Error("此应用登记了网址，请在离线时选择本地程序。");
      await launchCatalogApp(matches[0]);
      return { receipt: "已请求系统打开「" + matches[0].name + "」。" };
    }
    case "get_workbench_settings": return host.settings();
    case "get_windows_audio": return invoke("windows_audio");
    case "set_windows_audio": {
      if (args.volume === undefined && typeof args.muted !== "boolean") throw Error("请指定系统音量或静音状态");
      if (args.muted !== undefined && typeof args.muted !== "boolean") throw Error("静音状态无效");
      const volume = args.volume === undefined ? undefined : numeric(args.volume, 100);
      const audio = await invoke<{ volume: number; muted: boolean }>("windows_audio", { volume, muted: args.muted });
      return { ...audio, receipt: "系统音量为 " + audio.volume + "%" + (audio.muted ? "（静音）" : "") + "。" };
    }
    case "set_workbench_setting": {
      const key = choice(args, "key", workbenchSettings);
      const allowed = key === "theme" ? ["light", "dark"] : key === "music_rhythm" ? ["album", "fixed", "off"] : ["on", "off"];
      const value = choice(args, "value", allowed);
      await host.change(key, value);
      return { saved: true, key, value, receipt: settingLabels[key] + "已设为" + settingValues[value] + "。" };
    }
    case "open_desktop_shortcut": {
      const target = choice(args, "target", shortcuts);
      await host.shortcut(target);
      return { opened: target, receipt: "已打开" + shortcutLabels[target] + "。" };
    }
    case "search_music": {
      const query = field(args, "query");
      const requested = args.source === undefined ? playbackSources : [kind()];
      const matches = await Promise.allSettled(requested.map(async platform => {
        if (platform !== "local") return (await musicService.search(platform, query, ctx)).items.slice(0, 6).map(toSong);
        const { tracks } = await listLibrary();
        const field = args.field === "artist" || args.field === "album" || args.field === "title" ? args.field : undefined;
        return tracks.filter(track => track.availability === "available").map(indexLibraryTrack)
          .filter(libraryQuery(query, field)).slice(0, 8).map(({ track }) => toSong(libraryTrack(track)));
      }));
      check();
      const songs = matches.flatMap(match => match.status === "fulfilled" ? match.value : []);
      rememberSongs(cache, songs);
      return { songs: songs.map(songSummary), unavailable_sources: requested.filter((_, index) => matches[index].status === "rejected") };
    }
    case "get_music_status": return { ...playbackStatus(), index: player.index, ...(args.view === "queue" ? { queue: player.queue.slice(0, 25).map(songSummary) } : {}) };
    case "play_music": {
      const songs = playbackIds(args).map(id => selected(id));
      await player.setQueue(songs, 0);
      check();
      if (player.queue.length !== songs.length || songs.some((track, index) => player.queue[index]?.id !== track.id)) {
        throw Error("播放队列已发生变化。");
      }
      if (!player.playing && songs.length > 1) {
        throw Error("已更新 " + songs.length + " 首歌的队列，第一首未能开始播放。" + (player.error ? " " + player.error : ""));
      }
      const status = verifyPlaying(songs[0]);
      const changedLoop = songs.length > 1 && player.mode === "one";
      if (changedLoop) player.setMode("all");
      const upcoming = player.queue.slice(1).map(songSummary);
      const receipt = [
        "正在播放" + trackLabel(status.song ?? songSummary(songs[0])) + (songs[0].source === "local" ? "" : "（" + musicSourceName[songs[0].source as SourceId] + "）") + "。",
        upcoming.length ? "之后依次播放 " + upcoming.map(trackLabel).join(" → ") + "。" : "",
        changedLoop ? "已切换为列表循环，让队列可以自动续播。" : "",
      ].filter(Boolean).join("\n");
      return { ...playbackStatus(), receipt };
    }
    case "control_music": {
      const action = choice(args, "action", playbackActions);
      if (action === "volume") player.setVolume(numeric(args.value, 100) / 100);
      else if (action === "loop_all" || action === "loop_one") {
        player.setMode(action === "loop_all" ? "all" : "one");
      } else {
        if (!player.song) throw Error("尚未选择歌曲");
        if (action === "pause") {
          if (player.playing || player.loading) player.toggle();
        } else if (action === "seek") {
          if (player.dur <= 0) throw Error("歌曲时长尚未就绪");
          player.seek(numeric(args.value, player.dur));
        } else {
          const index = action === "resume" ? player.index : (player.index + (action === "next" ? 1 : -1) + player.queue.length) % player.queue.length;
          if (offline && player.queue[index]?.source !== "local") throw Error("目标是在线歌曲，本轮要求离线。");
          if (action === "resume") await player.playFrom(player.cur);
          else await player.playAt(index, true);
          check();
          verifyPlaying();
        }
      }
      const status = playbackStatus();
      const track = status.song ? trackLabel(status.song) : "";
      const receipt = action === "volume" ? "播放器音量为 " + status.volume + "%。"
        : action === "loop_all" || action === "loop_one" ? "播放模式为" + (status.loop === "all" ? "列表循环。" : "单曲循环。")
          : action === "seek" ? "已跳转到 " + fmtTime(status.position) + "。"
            : (player.playing ? "正在播放" : "已暂停") + track + "。";
      return { ...status, receipt };
    }
    case "edit_music_queue": {
      const action = choice(args, "action", queueActions);
      if (args.play_now !== undefined && typeof args.play_now !== "boolean") throw Error("立即播放选项无效。");
      const platform = kind(), id = field(args, "song_id");
      if (action === "remove") {
        const index = player.queue.findIndex(song => song.id === id && song.source === platform);
        if (index >= 0) player.removeFromQueue(index);
        return { source: platform, queue_size: player.queue.length, changed: index >= 0,
          receipt: index >= 0 ? "已从播放队列移除歌曲。" : "播放队列里没有这首歌。" };
      }
      const song = selected();
      const position = action === "insert" ? numeric(args.position, Math.max(player.queue.length, player.queueFor(platform).length) + 1) - 1
        : action === "next" ? "next" : "end";
      const inserted = player.queueTrack(song, position, true);
      if (player.queue[inserted]?.id !== id || player.queue[inserted]?.source !== platform) throw Error("播放器未能更新队列。");
      const receipt = (action === "insert" ? "已插入队列第 " + (inserted + 1) + " 首 "
        : action === "next" ? "已排为下一首" : "已加入队尾") + trackLabel(songSummary(song)) + (platform === "local" ? "" : "（" + musicSourceName[platform] + "）") + "。";
      if (!args.play_now) return { ...playbackStatus(), source: platform, receipt };
      await player.playAt(inserted, true);
      check();
      if (!player.playing || player.song?.id !== id || player.song.source !== platform || player.index !== inserted) {
        throw Error(receipt + "未能立即播放。" + (player.error ? " " + player.error : ""));
      }
      return { ...playbackStatus(), receipt: receipt + "\n正在播放" + trackLabel(songSummary(player.displaySong ?? song)) + "。" };
    }
    case "list_music_playlists": {
      const platform = kind();
      const list = (await playlistList(platform)).filter(item => args.combined === undefined || args.combined === item.combined);
      const start = Math.floor(numeric(args.offset ?? 0, list.length));
      return list.slice(start, start + 50);
    }
    case "get_music_playlist":
    case "play_music_playlist":
    case "copy_online_playlist": {
      const platform = kind();
      let id: string;
      let combined = false;
      if (args.playlist_id === undefined && args.playlist_name !== undefined && name !== "copy_online_playlist") {
        const title = field(args, "playlist_name", 80);
        const matches = (await playlistList(platform)).filter(item => item.name === title && (args.combined === undefined || args.combined === item.combined));
        check();
        if (matches.length !== 1) throw Error(matches.length ? "有同名歌单，请查询歌单列表并指定 ID。" : "未找到歌单《" + title + "》。");
        id = matches[0].id;
        combined = matches[0].combined;
      } else {
        id = field(args, "playlist_id");
        if (name === "play_music_playlist" && platform === "local") combined = (await playlistList(platform)).some(item => item.id === id && item.combined);
      }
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
        const committed = await playlists.add(null, songs, field(args, "name", 80), true);
        if (!committed.persisted) throw Error("后端未确认歌单保存");
        window.dispatchEvent(new Event("wb-playlists-changed"));
        return committed;
      }
      if (offline && songs.some(song => song.source !== "local")) throw Error("歌单含在线歌曲，请选择仅含本地歌曲的歌单。");
      await player.playPlaylist(songs, 0, combined, platform === "local" ? id : null);
      check();
      const status = verifyPlaying(songs[0]);
      const changedLoop = songs.length > 1 && player.mode === "one";
      if (changedLoop) player.setMode("all");
      return { ...playbackStatus(), selected: songs.length, total, complete, receipt: "正在播放" + trackLabel(status.song ?? songSummary(songs[0])) + "。已排入 " + songs.length + " 首。" + (changedLoop ? "已切换为列表循环。" : "") + (!complete ? "平台仅返回了部分曲目。" : "") };
    }
    case "edit_music_playlist": {
      const action = choice(args, "action", playlistActions);
      const id = action === "create" ? null : field(args, "playlist_id");
      let result: unknown;
      if (action === "create" || action === "rename") {
        const title = field(args, "name", 80);
        result = { id: await playlists.save(id, title, action === "create" && args.combined === true), receipt: (action === "create" ? "已创建" + (args.combined === true ? "综合" : "本地") + "歌单" : "歌单已改名为") + "《" + title + "》。" };
      }
      else if (action === "add" && id) {
        const saved = await playlists.add(id, [selected()]);
        if (!saved.persisted) throw Error("后端未确认歌单保存");
        result = { ...saved, receipt: saved.added ? "已添加到歌单。" : saved.duplicates ? "这首歌已在歌单中。" : "歌曲已跳过，歌单未添加新曲目。" };
      }
      else if (action === "remove" && id) { await playlists.remove(id, field(args, "item_id")); result = { removed: true }; }
      else if (id) { await playlists.delete(id); result = { deleted: true }; }
      window.dispatchEvent(new Event("wb-playlists-changed"));
      return result;
    }
    default: throw Error("此工具不可用");
  }
}

export function formatLocalDesktopRead(name: string, args: Record<string, unknown>, result: string): string {
  if (name === "list_music_sources") return "可以从" + playbackSources.map(source => musicSourceName[source]).join("、") + "点歌。直接说「用酷狗播放《晴天》」或「在 QQ 音乐搜《晴天》」，也可以输入点歌指令后选择音源。";
  if (name === "search_music") {
    const found = JSON.parse(result) as { songs: { title: string; artist: string; album?: string }[]; unavailable_sources: string[] };
    const platform = musicSourceName[(args.source ?? "local") as SourceId];
    return found.unavailable_sources.length ? "读取" + platform + "失败，请重试。" : found.songs.map(song => [song.title, song.artist, song.album].filter(Boolean).join(" · ")).join("\n") || platform + "没有匹配的歌曲。";
  } else if (name === "get_music_status") {
    const status = JSON.parse(result);
    return args.view === "queue" ? [
      "播放队列共 " + status.queue_size + " 首。",
      ...status.queue.map((song: { title: string; artist: string }, i: number) => (i + 1) + ". " + [song.title, song.artist, i === status.index ? status.state : ""].filter(Boolean).join(" · ")),
      status.queue_size > status.queue.length ? "已显示前 " + status.queue.length + " 首。" : "",
    ].filter(Boolean).join("\n") : [status.state, status.song?.title, status.song?.artist].filter(Boolean).join(" · ");
  } else if (name === "list_music_playlists") {
    const lists = JSON.parse(result) as { name: string; id: string; combined: boolean; count: number }[];
    const names = new Set(lists.map(item => item.name));
    const platformLabel = args.source && args.source !== "local" ? musicSourceName[args.source as SourceId] + "歌单" : "本地歌单";
    const rows = lists.map(item => [item.name, item.combined ? "综合歌单" : platformLabel, item.count + " 首", names.size < lists.length ? "ID " + item.id : ""].filter(Boolean).join(" · ")).join("\n") || "还没有符合条件的歌单。";
    return lists.length === 50 ? rows + "\n本页显示 50 个歌单。" : rows;
  } else if (name === "get_music_playlist") {
    const list = JSON.parse(result) as { total: number; items: { title: string; artist: string; valid: boolean }[] };
    return ["《" + (args.playlist_name ?? args.playlist_id) + "》共 " + list.total + " 首。", ...list.items.map((song, i) =>
      (i + 1) + ". " + [song.title, song.artist, song.valid ? "" : "不可播放"].filter(Boolean).join(" · ")), list.total > list.items.length ? "已显示前 " + list.items.length + " 首。" : ""].filter(Boolean).join("\n");
  } else if (name === "query_task_plan") {
    const plan = JSON.parse(result) as { completed: number; total: number; matches: number; tasks: { text: string; section: string; checked: boolean }[] };
    return ["任务计划已完成 " + plan.completed + " / " + plan.total + " 项。", ...plan.tasks.map(task => (task.checked ? "✓ " : "○ ") + [task.section, task.text].filter(Boolean).join(" · ")),
      plan.matches > plan.tasks.length ? "已显示前 " + plan.tasks.length + " 项。" : ""].filter(Boolean).join("\n");
  } else if (name === "search_apps") {
    const list = JSON.parse(result) as { total: number; apps: { name: string; category: string }[] };
    return list.apps.length ? ["共 " + list.total + " 个应用。", ...list.apps.map(app => app.name + " · " + app.category),
      list.total > list.apps.length ? "已显示前 " + list.apps.length + " 个。" : ""].filter(Boolean).join("\n") : "应用目录中没有符合条件的应用。";
  } else if (name === "get_workbench_settings") {
    const settings = JSON.parse(result);
    const rhythm: Record<string, string> = { album: "跟随封面", fixed: "固定配色", off: "关闭" };
    return ["主题 · " + (settings.theme === "dark" ? "深色" : "浅色"), "减少透明效果 · " + (settings.reduce_transparency ? "开启" : "关闭"), "播放岛 · " + (settings.player_dock ? "开启" : "关闭"), "音乐律动 · " + (rhythm[settings.music_rhythm] ?? settings.music_rhythm)].join("\n");
  } else if (name === "get_windows_audio") {
    const audio = JSON.parse(result);
    return "系统音量 " + audio.volume + "%" + (audio.muted ? "（静音）" : "") + "。";
  }
  return result;
}
