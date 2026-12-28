import type { SourceId } from "./music/types";
import { commandText, informationalCommand, localReadCommand, localWriteCommand, parseCommandNumber, type LocalCommand } from "./agentCommands";
import { estimateTokens, type AgentSession, type ChatMessage, type ModelMessage } from "./agentConversation";
import { readableAssistantText } from "./agentToolOutput";
import type { ToolDef } from "./tools";
import { addDays, parseDate, todayStr } from "./types";

export type LocalModel = { id: string; name: string; size: number; custom?: boolean };
export const DEFAULT_LOCAL_MODEL: LocalModel = { id: "qwen3.5-2b-local", name: "Qwen3.5-2B", size: 1_280_835_840 };
export const LOCAL_CONTEXTS = [2048, 4096, 8192] as const;
export const LOCAL_CONTEXT_KEY = "wb_local_agent_context";
export type LocalContext = typeof LOCAL_CONTEXTS[number];
export type LocalModelStatus = {
  path: string; ready: boolean; busy: boolean; downloading: boolean; has_files: boolean;
  runtime: boolean; received: number; size: number; free?: number | null;
};
export type LocalGpuStatus = { preferredGpu?: string | null; activeGpu?: string | null; activeCpu: boolean; cpuFallback: boolean; detectionError: boolean };
export type LocalCompute = "auto" | "cpu" | "gpu";
export const LOCAL_COMPUTE_KEY = "wb_local_agent_compute";

export function readLocalCompute(): LocalCompute {
  try {
    const value = localStorage.getItem(LOCAL_COMPUTE_KEY);
    return value === "cpu" || value === "gpu" ? value : "auto";
  } catch { return "auto"; }
}

export function localReplyLanguage(question: string): "en" | "zh" | undefined {
  if (/(?:请|用|以)\s*英文|\b(?:reply|respond|answer|write)\s+in\s+English\b/i.test(question)) return "en";
  if (/用\s*(?:简体)?中文|\b(?:reply|respond|answer|write)\s+in\s+(?:Simplified )?Chinese\b/i.test(question)) return "zh";
  const main = question.replace(/「[^」]*」|“[^”]*”|"[^"]*"|https?:\/\/\S+/g, "");
  const han = (main.match(/\p{Script=Han}/gu) ?? []).length;
  const latin = (main.match(/[A-Za-z]/g) ?? []).length;
  return han > 0 && han * 2 >= latin ? "zh" : latin >= 3 ? "en" : undefined;
}

export function localClockReply(question: string): string | undefined {
  const text = question.trim().replace(/[。？?！!]+$/u, "");
  const now = new Date();
  if (/^(?:请问[，, ]*)?(?:现在|当前|此刻)(?:是)?(?:几点(?:钟)?|什么时间)(?:了)?$/u.test(text)) {
    return `现在是 ${now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}。`;
  }
  if (/^(?:what time is it(?: now)?|what(?:'s| is) the (?:current )?time)$/i.test(text)) {
    return `It's ${now.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}.`;
  }
  const day = /^(?:请问[，, ]*)?(今天|明天|昨天|后天|前天)(?:是)?(?:星期几|周几|礼拜几|几号|什么日期|什么日子)$/u.exec(text)?.[1];
  const english = /^(?:what (?:day(?: of the week)?|date) is it(?: today)?|what (?:day(?: of the week)?|date) is today|what(?:'s| is) today(?:'s date)?)$/i.test(text);
  if (!day && !english) return;
  const offset = day === "明天" ? 1 : day === "昨天" ? -1 : day === "后天" ? 2 : day === "前天" ? -2 : 0;
  const date = parseDate(addDays(todayStr(), offset));
  const label = date.toLocaleDateString(english ? "en" : "zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "long" });
  return english ? `Today is ${label}.` : `${day}是 ${label}。`;
}

export function localPastSchedule(question: string): string | undefined {
  return /^(?:请问[，, ]*|帮我查(?:一下)?\s*)?(?:上一次|上次|最近一次|上一场)(?:的)?\s*([^，。！？；!?\n]{1,60}?)(?:是)?(?:在)?(?:什么时间|什么时候|哪天|几号)(?:举行|开始|结束|考的|开的)?[。？?！!\s]*$/u.exec(question.trim())?.[1].trim();
}

export type QueuePlacement = "next" | "queue" | number;
export type LocalPlaybackRequest = { title: string; artist?: string; placement?: QueuePlacement; playNow?: boolean; source?: SourceId };

const musicPlatforms: Record<string, SourceId> = {
  本地曲库: "local", 本地: "local", 网易云音乐: "netease", 网易云: "netease", netease: "netease",
  酷狗音乐: "kugou", 酷狗: "kugou", kugou: "kugou", kugoumusic: "kugou",
  qq音乐: "qqmusic", qqmusic: "qqmusic", qq: "qqmusic",
};
const platformName = String.raw`本地曲库|本地|网易云(?:音乐)?|netease|酷狗(?:音乐)?|kugou(?:\s*music)?|qq(?:\s*(?:音乐|music))?`;
const prefixPlatform = new RegExp(String.raw`^(?:现在|先|请|再)?\s*(?:在|再|到|从|用|去|使用)?\s*(${platformName})(?:平台)?\s*(?:上|里|中)?[，,：:\s]*(.+)$`, "iu");
const embeddedPlatform = new RegExp(String.raw`^(播放(?:一首)?|放一首|点一首|找一首|搜索)\s*(?:在|来自|从)?\s*(${platformName})(?:平台)?(?:\s*(?:上|里|中)(?:的)?|的|(?=[《「“\s]))\s*(.+)$`, "iu");
const suffixPlatform = new RegExp(String.raw`^(.+?)[，,、\s]*(?:用|使用|从|在)\s*(${platformName})(?:平台)?(?:上|里|中)?(?:来)?(?:播放|播|放)?$`, "iu");

function platformCommand(question: string) {
  const text = commandText(question);
  const prefix = prefixPlatform.exec(text);
  const embedded = !prefix ? embeddedPlatform.exec(text) : null;
  const suffix = !prefix && !embedded ? suffixPlatform.exec(text) : null;
  const name = prefix?.[1] ?? embedded?.[2] ?? suffix?.[2];
  if (!name) return { text };
  const request = prefix?.[2] ?? (embedded ? embedded[1] + embedded[3] : suffix![1]);
  const command = commandText(request).replace(/^(?:搜(?:索|一下)?|找(?:到)?)(?:并|后)(?:立即)?播放/u, "播放");
  if (!/放|播|点歌|歌曲|曲库|歌单|队列|找|搜|听|插|下一首|上一首|版本/u.test(command)) return { text };
  return { text: command, source: musicPlatforms[name.replace(/\s+/gu, "").toLowerCase()] };
}

export function withMusicSource(question: string, platform: string) {
  return "在" + platform + "，" + platformCommand(question).text;
}

const changeMusicSource = new RegExp(String.raw`^(?:那|再)?(?:换到|切到|换成|改用|换用|用|在)?\s*(${platformName})(?:上)?(?:再)?(?:试试|试一下|搜搜|搜一下|找找|呢)?$`, "iu");
export function retryMusicQuestion(question: string, previous?: string) {
  if (!previous) return;
  const match = changeMusicSource.exec(commandText(question));
  if (match) return withMusicSource(previous, match[1]);
}

export function musicChoiceNumber(question: string) {
  const match = /^(?:(?:就)?(?:选(?:择)?|播放|放|要))?\s*第\s*([0-9０-９一二两三四五六七八九十]+)\s*(?:个(?:版本)?|首(?:歌)?|项)$/u.exec(commandText(question));
  return match ? parseCommandNumber(match[1]) : undefined;
}

const namedPlaylistSource = new RegExp(String.raw`^(播放|查看|列出|查询)?(?:我的)?\s*(${platformName})\s*(?:的)?(歌单.*)$`, "iu");

export function platformPlaylistCommand(question: string): LocalCommand | undefined {
  const named = namedPlaylistSource.exec(commandText(question));
  const platform = named
    ? { source: musicPlatforms[named[2].replace(/\s+/gu, "").toLowerCase()], text: (named[1] ?? "") + named[3] }
    : platformCommand(question);
  if (!platform.source || !platform.text.includes("歌单")) return;
  const command = localReadCommand(platform.text) ?? localWriteCommand(platform.text);
  if (command && ["list_music_playlists", "get_music_playlist", "play_music_playlist"].includes(command.name)
    && command.args.combined === undefined) {
    return { name: command.name, args: { ...command.args, source: platform.source } };
  }
}

export function platformMusicSearch(question: string): LocalCommand | undefined {
  const { text, source } = platformCommand(question);
  if (!source || informationalCommand(question)) return;
  const match = /^(?:搜索|搜一下|找一首|搜一首|搜搜|搜)\s*(?:歌曲\s*[:：]\s*)?(.+?)$/u.exec(text);
  if (!match || /并|然后|接着|挑出|推荐|适合|[，,；;\n]/u.test(match[1].replace(/《[^》]+》/gu, "歌"))) return;
  return { name: "search_music", args: { source, query: match[1].replace(/^《([^》]+)》$/u, "$1").trim() } };
}

export const requestedMusicSource = (question: string) => informationalCommand(question) ? undefined : platformCommand(question).source;
export const offlineMusicOnly = (question: string) => /(?:不要|不用|无需|请勿|禁止|别|不)\s*联网|仅本地|只在本地|离线|\b(?:offline only|local only|do not go online)\b/i.test(question.replace(/《[^》]*》|「[^」]*」|“[^”]*”/gu, ""));

export function requestedMusicPosition(question: string) {
  const text = commandText(question).replace(/《[^》]+》|「[^」]+」|“[^”]+”/gu, "歌曲");
  const position = /(?:放在|放到|排在|排到|插在|插到|插入(?:到)?|设为)(?:[^，,。]{0,16}?)第\s*([0-9０-９一二两三四五六七八九十百千]+)\s*(?:首|位|个位置)/u.exec(text)?.[1];
  const number = position && parseCommandNumber(position);
  return typeof number === "number" && Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

export function asksToInsertTrack(question: string) {
  const text = commandText(question).replace(/《[^》]+》|「[^」]+」|“[^”]+”/gu, "歌曲");
  return !informationalCommand(text) && /(?:插播|插队播放|(?:插入|插到|插在|排到|排在|放到|放在|设为|加入|加到|放进)(?:.{0,24})(?:队列|队尾|第\s*[0-9０-９一二两三四五六七八九十百千]+\s*(?:首|位|个位置)|下一(?:首|曲))|^下一(?:首|曲)(?:歌)?(?:请|我想)?(?:播放|放|播|听).)/u.test(text);
}

function queueSongRequest(text: string): LocalPlaybackRequest | undefined {
  const placementText = text.replace(/^(?:现在|先|马上|立刻)?\s*(?:插入|插播)\s*(.{1,104}?)\s*(?:到|在)(?=\s*(?:第|下一|(?:当前)?(?:播放)?队列))/u, "把$1插到");
  const match = /^(?:现在|先|马上|立刻)?\s*(?:把|将|播放(?:一首|首)?|放(?:一首|首)|点(?:一首|首))\s*(.{1,104}?)\s*(?:放在|放到|排在|排到|插到|插在|插入(?:到)?|设为)\s*(?:(?:当前)?(?:播放)?队列(?:里的|中的|的|里|中)?\s*)?(下一(?:首|曲)|第\s*([0-9０-９一二两三四五六七八九十百千]+)\s*(?:首|位|个位置))(?:[，,]?\s*((?:然后|接着|再|并且|并)?\s*(?:马上|立刻|立即|现在|直接)?\s*(?:播放|播|放)(?:这(?:一)?(?:首|曲)(?:歌)?|它)?))?$/u.exec(placementText);
  if (!match) return;
  const [, track, , ordinal, start] = match;
  const placement = ordinal ? parseCommandNumber(ordinal) : "next";
  if (typeof placement === "number" && (!Number.isSafeInteger(placement) || placement < 1)) return;
  const song = localPlaybackRequest("播放" + track);
  if (song) return { ...song, placement, ...(start ? { playNow: true } : {}) };
}

export function localPlaybackRequest(question: string): LocalPlaybackRequest | undefined {
  let text = commandText(question).replace(/^(?:那就|那么|那|再|先|请依次|依次|按顺序)(?=放|播|加|换|点|来)/u, "");
  if (informationalCommand(text)) return;
  const insertion = queueSongRequest(text);
  if (insertion) return insertion;
  // Accept both verb-first and object-first queue commands.
  text = text.replace(/^(?:把|将)(.+?)(?:排在|放在|排到|设为)下一(?:首|曲)(?:播放)?$/u, "下一首放$1")
    .replace(/^(?:把|将)(.+?)(?:加入|加到|放进|排到)(?:播放队列|队尾)$/u, "加一首$1");
  const match = /^(下一(?:首|曲)(?:歌)?(?:请|我想)?(?:播放|放|播|听)|(?:加|添)(?:入队列|到队列|一首|首)|播放|放|想听|我想听|换成|来一首|点(?:一首|首|播)|[换切](?:一首|首))\s*((?:《[^》]+》|「[^」]+」|“[^”]+”|[^《》「」“”，,。！？；;!?\n])+?)$/u.exec(text);
  if (!match) return;
  const [, verb, request] = match;
  const placement = /^下一/u.test(verb) ? { placement: "next" as const } : /^[加添]/u.test(verb) ? { placement: "queue" as const } : {};
  const subject = request.replace(/^(?:一下|一首|首)\s*/u, "").trim();
  const outsideTitles = subject.replace(/《[^》]+》|「[^」]+」|“[^”]+”/gu, "歌曲");
  if (!subject || subject.length > 104 || /然后|并且|接着|和上一首|怎么|如何|在(?:网易云|酷狗|QQ音乐)/iu.test(outsideTitles)) return;
  const named = /^([^《》「」“”]{1,50}?)的\s*(?:《([^《》]+)》|「([^「」]+)」|“([^“”]+)”|([^《》「」“”]+))$/u.exec(subject);
  if (named) {
    if (/^(?:歌单|播放列表)(?:\s|$)/u.test(named[5]?.trim() ?? "")) return;
    return { ...placement, artist: named[1].trim(), title: (named[2] ?? named[3] ?? named[4] ?? named[5]).trim() };
  }
  const title = /^(?:《([^《》]+)》|「([^「」]+)」|“([^“”]+)”)$/u.exec(subject);
  if (title) return { ...placement, title: (title[1] ?? title[2] ?? title[3]).trim() };
  const requestsTrack = verb !== "放" || /^(?:一首|首)/u.test(request);
  if (requestsTrack && !/[《》「」“”]|歌单|播放列表|播放队列/u.test(subject) && !/^(?:队列|器|岛)$/.test(subject)
    && !/^(?:随便|随机|任意)|^(?:音乐|歌曲|歌|(?:别的|其他|另一首|当前|这|那|上一|下一)首?(?:歌)?|下一曲|上一曲)$/u.test(subject)) {
    return { ...placement, title: subject };
  }
}

export function localPlaybackRequests(question: string): LocalPlaybackRequest[] | undefined {
  if (informationalCommand(question)) return;
  const platform = platformCommand(question);
  const source = platform.source;
  const text = source ? platform.text.replace(/^放(?!一首|首|在|到)/u, "播放") : platform.text;
  const insertion = queueSongRequest(text);
  if (insertion) return [source ? { ...insertion, source } : insertion];
  const splitAfter = /\s*[，,、；;]\s*(?=(?:然后|接着|之后|再)?\s*(?:放|播|一首|首|《|「|“))|\s*[，,；;]\s*(?=[^\s，,、；;]{1,48}的)|\s*(?:然后|接着|之后|再)(?=\s*(?:放|播))|\s*(?:和|以及)(?=\s*(?:一首|首|《|「|“))/gu;
  const parts = text.split(/(《[^》]*》|「[^」]*」|“[^”]*”)/u);
  // Let separators at the end of a plain-text segment see the following opening quote.
  const split = parts.map((part, index) => {
    if (index % 2) return part;
    const quote = parts[index + 1]?.[0];
    if (!quote) return part.replace(splitAfter, "\n");
    return (part + quote).replace(splitAfter, "\n").slice(0, -1);
  });
  const clauses = split.join("").split("\n").map(part => part.trim()).filter(Boolean);
  const first = clauses[0] && localPlaybackRequest(clauses[0]);
  if (!first) return;
  if (clauses.length === 1) return [source ? { ...first, source } : first];
  if (first.placement || clauses.length > 12) return;
  const songs = [first];
  for (const clause of clauses.slice(1)) {
    const text = clause.replace(/^(?:然后|接着|之后|再)\s*/u, "");
    const song = /^(?:放|播)/u.test(text) ? localPlaybackRequest(text)
      : /^(?:一首|首|《|「|“)|^[^，,；;。]{1,48}的/u.test(text) ? localPlaybackRequest("播放" + text) : undefined;
    if (!song || song.placement) return;
    songs.push(song);
  }
  return source ? songs.map(song => ({ ...song, source })) : songs;
}

export function readLocalContext(): LocalContext {
  try {
    const value = Number(localStorage.getItem(LOCAL_CONTEXT_KEY));
    return LOCAL_CONTEXTS.find(size => size === value) ?? 4096;
  } catch { return 4096; }
}

export const asksForLocalRoute = (question: string) => /(?:请勿|不要|禁止|无需|不用|别|不)\s*(?:联网|上网|用\s*API|调用\s*API|用云端)|仅本地|只在本地|只用本地|离线回答|\b(?:offline only|local only|do not (?:browse|use the cloud)|don't (?:browse|use the cloud))\b/i.test(question);

export function autoChatCapability(question: string, attachments: { kind?: string; cloudFileId?: string }[]): "web" | "image" | "document" | "api" | undefined {
  if (asksForLocalRoute(question)) return;
  if (/https?:\/\/|联网|上网|网上查|搜索公开|查(?:下|一下)?官网|\b(?:search the web|browse online|look up online|open this link)\b/i.test(question)) return "web";
  if (attachments.some(file => file.cloudFileId)) return "document";
  if (attachments.some(file => file.kind === "image")) return "image";
  if (/(?:用|调用|走)\s*(?:API|云端(?:模型)?)|交给云端|\b(?:use (?:the )?(?:API|cloud model)|send to the cloud)\b/i.test(question)) return "api";
}

export function apiChatHistory(history: ModelMessage[], route: string) {
  let scope: unknown = "local";
  return history.flatMap(message => {
    if (message.role === "user") scope = message.chatRoute ?? "local";
    if (scope === "local") return [];
    const { chatRoute: _, ...wire } = message;
    if (scope === route) return [wire];
    if (wire.role !== "user" && wire.role !== "assistant") return [];
    const text = modelText(wire.content);
    return text ? [{ role: wire.role, content: text, ...(Array.isArray(wire._permScope) ? { _permScope: wire._permScope } : {}) }] : [];
  });
}

const groups: ReadonlyArray<{ pattern: RegExp; names: string[] }> = [
  { pattern: /音源|哪些.{0,6}(?:音乐|点歌|播放)平台|音乐平台|支持.{0,8}(?:酷狗|QQ音乐)|\bmusic (?:sources|platforms)\b/i, names: ["list_music_sources"] },
  { pattern: /任务计划|计划文件|计划进度|\b(?:task plan|plan file)\b/i, names: ["query_task_plan"] },
  { pattern: /复盘|周报|月报|\b(?:monthly|weekly) (?:report|review|summary)\b/i, names: ["get_review_summary"] },
  { pattern: /应用|启动器|\b(?:apps?|application|launcher)\b/i, names: ["search_apps", "open_catalog_app"] },
  { pattern: /歌单|播放列表|\bplaylists?\b/i, names: ["list_music_playlists", "get_music_playlist", "play_music_playlist", "edit_music_playlist", "copy_online_playlist"] },
  { pattern: /记忆|记住|你还记得|我的偏好|\b(?:memor(?:y|ies)|remember|recall|preferences)\b/i, names: ["search_memory", "save_memory"] },
  { pattern: /工作台设置|工作台偏好|主题|深色|浅色|暗色|亮色|透明|播放岛|律动|\b(?:theme|transparency|player dock|rhythm|workbench settings)\b/i, names: ["get_workbench_settings", "set_workbench_setting"] },
  { pattern: /快捷待办|快捷日程|快捷记账|播放器|(?:声音|显示|蓝牙|网络|通知)设置|\b(?:player|bluetooth|display settings|sound settings|network settings|notification settings)\b/i, names: ["open_desktop_shortcut"] },
  { pattern: /流水|账本|账单|明细|花了|赚了|支出|收入|\b(?:transactions?|ledger|expenses?|income|spent)\b/i, names: ["query_transactions"] },
  { pattern: /待办|提醒|任务|完成|勾掉|标记|计划|\b(?:to.?do|task|remind|reminder|complete|finish|checklist|mark|done)\b/i,
    names: ["query_todo", "create_todo", "complete_todo", "delete_todo"] },
  { pattern: /日程|安排|空闲|日历|会议|行程|约会|考试|测验|\b(?:calendar|schedule|event|meeting|appointment|exam|free time|availability)\b/i,
    names: ["query_schedule", "find_free_slot", "create_schedule"] },
  { pattern: /预算|记账|收支|花了|支出|收入|消费|块钱|\d\s*(?:元|块)|\b(?:budget|expense|spent|spending|transaction|income|cost|paid)\b/i,
    names: ["get_budget_status", "add_txn", "set_budget"] },
  { pattern: /音量|静音|\b(?:volume|mute|unmute)\b/i, names: ["get_windows_audio", "set_windows_audio"] },
  { pattern: /音乐|歌曲|播放|点歌|听歌|想听|队列|单曲循环|列表循环|(?:帮我|给我|请)?放(?:一首|首|一下)|歌单|暂停|上一首|下一首|\b(?:music|songs?|playlists?|play|listen|playback|pause|tracks?|queue)\b/i,
    names: ["search_music", "get_music_status", "play_music", "control_music", "edit_music_queue"] },
];

const writeIntent: Record<string, RegExp> = {
  open_catalog_app: /打开|启动|\b(?:open|launch|start)\b/i,
  save_memory: /记住|保存.{0,8}记忆|\b(?:remember that|remember my|save .*memory)\b/i,
  set_workbench_setting: /切换|设置为|设为|调成|改成|打开|开启|启用|关闭|\b(?:switch|set|turn|enable|disable|change)\b/i,
  open_desktop_shortcut: /打开|启动|进入|\b(?:open|launch)\b/i,
  edit_music_playlist: /创建|新建|改名|重命名|添加|加入|加到|移除|移出|删掉|删除|\b(?:create|rename|add|remove|delete)\b/i,
  copy_online_playlist: /复制|另存|保存为|\b(?:copy|save|duplicate)\b/i,
  play_music_playlist: /播放|想听|放一下|\b(?:play|listen)\b/i,
  create_todo: /创建|新增|添加|加个|建待办|列为|提醒|\b(?:add|create|remind|new|make)\b/i,
  complete_todo: /完成|勾掉|标成|标为|标记|\b(?:complete|finish|mark|check off|done)\b/i,
  delete_todo: /删除|删掉|移除|\b(?:delete|remove)\b/i,
  create_schedule: /创建|新增|添加|安排.{0,12}(提醒|日程|会议)|约(?:个|一场)|\b(?:add|create|book|set up)\b|\bschedule\s+(?:a|an|the)\b/i,
  add_txn: /记账|记一笔|记下|花了|花费|入账|付款|\b(?:record|log|spent|paid|received|add)\b/i,
  set_budget: /设置|调整|改为|设成|\b(?:set|change|adjust|update)\b/i,
  set_windows_audio: /调|改|设|增大|减小|静音|\b(?:set|change|mute|unmute|raise|lower|increase|decrease)\b/i,
  play_music: /播放|点歌|听歌|想听|放(?:一首|首|一下)|\b(?:play|listen)\b/i,
  edit_music_queue: /插播|队列|队尾|(?:放|排|插)(?:在|到)|下一首|\b(?:queue|enqueue|insert|play next)\b/iu,
  control_music: /暂停|继续播放|上一首|下一首|播放进度|音量|跳到|跳转|循环|\b(?:pause|resume|skip|previous|seek|next|volume|loop|repeat)\b/i,
};

export function displayLocalQuery(tool: string, question: string) {
  return ["query_todo", "query_schedule", "query_transactions", "get_budget_status", "find_free_slot", "search_memory"].includes(tool)
    && !/分析|总结|归纳|比较|建议|排序|然后|并且|接着|\b(?:summarize|summarise|compare|prioriti[sz]e|explain|analyse|analyze|then)\b/i.test(question);
}

export function localTools(tools: ToolDef[], question: string, context: number, research: boolean) {
  const matches = groups.filter(group => group.pattern.test(question));
  const names = new Set(matches.flatMap(group => group.names));
  const musicSource = requestedMusicSource(question);
  if (musicSource) { names.add("search_music"); names.add("get_music_status"); names.add("play_music"); }
  if (names.has("list_music_playlists")) {
    names.delete("play_music");
    if (!/添加|加入|加到|\badd\b/i.test(question)) names.delete("search_music");
    if (!musicSource || musicSource === "local") names.delete("copy_online_playlist");
  }
  if (asksToInsertTrack(question)) {
    names.add("edit_music_queue");
    names.add("get_music_status");
    names.add("search_music");
    names.delete("play_music");
  }
  if (research) names.add("research_web");
  const byName = new Map(tools.map(tool => [tool.function.name, tool]));
  return [...names].flatMap(name => {
    const tool = byName.get(name);
    return tool && (!writeIntent[name] || !informationalCommand(question) && writeIntent[name].test(question)) ? [tool] : [];
  }).slice(0, context === 2048 ? 5 : 12).map(tool => {
    const musicScope = musicSource ?? "local";
    if (["play_music", "edit_music_queue", "search_music", "list_music_playlists", "get_music_playlist", "play_music_playlist", "copy_online_playlist", "edit_music_playlist"].includes(tool.function.name)) {
      const schema = tool.function.parameters as { properties: Record<string, unknown> };
      const readsPlaylist = ["list_music_playlists", "get_music_playlist"].includes(tool.function.name);
      const scopes = readsPlaylist && musicScope !== "local" ? [musicScope, "local"] : [musicScope];
      return { ...tool, function: { ...tool.function, parameters: { ...schema, properties: { ...schema.properties, source: { type: "string", enum: scopes } } } } };
    }
    return tool;
  });
}

export function modelText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter(part => part?.type === "text" && typeof part.text === "string").map(part => part.text).join("\n");
}

export function continuationSummary(chat: ChatMessage[], older?: string): string {
  const recent = chat.filter(message => !message.img && message.content.trim()).slice(-6)
    .map(message => message.role === "user" ? `User: ${extract(message.content, 380)}` : `Assistant: ${extract(readableAssistantText(message.content), 380)}`);
  return [older?.trim(), ...recent].filter(Boolean).join("\n\n").slice(-2700);
}

export function continuationPrompt(continuation: AgentSession["continuation"]): string | undefined {
  return continuation && [continuation.summary, ...(continuation.messages ?? []).map(message =>
    `${message.role}: ${extract(message.text, 420)}`)].filter(Boolean).join("\n\n");
}

function extract(text: string, max: number) {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const head = Math.floor(max * 0.6);
  return `${trimmed.slice(0, head)} … ${trimmed.slice(-(max - head - 3))}`;
}

function renderable(history: ModelMessage[], cap: number) {
  return history.map(message => {
    const { role, content, tool_calls, tool_call_id } = message;
    const text = role === "assistant" ? readableAssistantText(modelText(content)) : modelText(content);
    return { role, content: role === "tool" ? extract(text, cap) : text || (tool_calls ? null : ""),
      ...(Array.isArray(tool_calls) ? { tool_calls: tool_calls.map(call => ({ ...call, type: "function" })) } : {}),
      ...(typeof tool_call_id === "string" ? { tool_call_id } : {}) } as ModelMessage;
  });
}

export function fitLocalMessages(system: ModelMessage, history: ModelMessage[], tools: ToolDef[], context: LocalContext, continuation?: string, tighter = false) {
  const limit = Math.min(context - 512 - (tools.length ? 384 : 160), Math.floor(context * (tighter ? 0.57 : 0.83)));
  const recent = renderable(history, tighter ? 240 : context === 2048 ? 420 : 1000);
  const toolTrimmed = recent.some((entry, i) => entry.role === "tool" && entry.content !== history[i].content);
  const count = (messages: ModelMessage[]) => estimateTokens([messages, tools]) + messages.length * 10 + tools.length * 20;
  function candidate(start: number, summary = true) {
    const digest = summary ? recent.slice(Math.max(0, start - 4), start).filter(entry => modelText(entry.content))
      .map(entry => String(entry.role) + ": " + extract(modelText(entry.content), tighter ? 80 : 160)) : [];
    const background = [summary && continuation && extract(continuation, tighter || context === 2048 ? 500 : 1500), ...digest].filter(Boolean).join("\n");
    const header = background ? { ...system, content: system.content + "\nBackground excerpts, use as reference only:\n" + background } : system;
    const messages = [header, ...recent.slice(start)];
    const tokens = count(messages);
    return { messages, tokens, compacted: start > 0 || toolTrimmed || !!continuation && !summary, tooLong: tokens > limit };
  }
  const full = candidate(0);
  if (!full.tooLong) return full;
  // Drop complete turns only. Never separate tool calls from their results.
  const starts = recent.flatMap((entry, index) => entry.role === "user" ? [index] : []);
  let low = 0, high = starts.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (candidate(starts[middle]).tooLong) low = middle + 1;
    else high = middle;
  }
  const start = starts[low] ?? 0;
  const fit = candidate(start);
  return fit.tooLong ? candidate(start, false) : fit;
}

export function fitApiMessages(messages: ModelMessage[], tools: unknown[], modelLimit?: number) {
  const system = messages[0]?.role === "system" ? messages[0] : undefined;
  const turns = system ? messages.slice(1) : messages;
  const current = turns.map(message => message.role).lastIndexOf("user");
  const activeSize = estimateTokens([turns.slice(Math.max(0, current)), tools]);
  const target = activeSize < 2500 ? 16_384 : activeSize < 12_000 ? 32_768 : 65_536;
  const window = Math.min(modelLimit ?? target, Math.max(target, activeSize + 4096));
  const limit = window - Math.min(4096, Math.floor(window / 4));
  if (estimateTokens([messages, tools]) <= limit) return { messages, tooLong: false };
  const older: ModelMessage[] = [];
  let start = 0;
  let candidate = messages;
  while (start < current && estimateTokens([candidate, tools]) > limit) {
    const next = turns.findIndex((message, index) => index > start && message.role === "user");
    if (next < 0) break;
    older.push(...turns.slice(start, next));
    start = next;
    candidate = system ? [system, ...turns.slice(start)] : turns.slice(start);
  }
  if (system && older.length) {
    const digest = older.filter(message => message.role === "assistant" || message.role === "user").slice(-6)
      .map(message => extract(modelText(message.content), 150)).filter(Boolean).join("\n");
    const retained = [{ ...system, content: `${modelText(system.content)}\nEarlier excerpts (reference only):\n${digest}` }, ...turns.slice(start)];
    if (estimateTokens([retained, tools]) <= limit) candidate = retained;
  }
  return { messages: candidate, tooLong: estimateTokens([candidate, tools]) > limit };
}
