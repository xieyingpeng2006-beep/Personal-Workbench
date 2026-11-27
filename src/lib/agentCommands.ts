import { addDays, todayStr } from "./types";

// Match the command around the user's words. Titles, artists and original messages keep their spelling.
export function commandText(question: string) {
  const polite = /^(?:能不能|能否|可不可以|可以)(?:帮我|替我|给我)/u.test(question.trim());
  const text = question.trim()
    .replace(/^(?:不要联网|不用联网|只在本地|仅本地)[，,：:\s]+/u, "")
    .replace(/^(?:能不能|能否|可不可以|可以)(?=帮我|替我|给我)/u, "")
    .replace(/^(?:麻烦(?:你)?|劳驾|请问|请)(?:[，,]\s*)?/u, "")
    .replace(/^(?:帮我|替我|给我)\s*/u, "")
    .replace(/[。！？!?]+$/u, "").trim();
  return polite ? text.replace(/[吗么]$/u, "") : text;
}

const outsideTitles = (text: string) => text.replace(/《[^》]+》|「[^」]+」|“[^”]+”|"[^"]+"/gu, "…");
export function informationalCommand(question: string) {
  const text = outsideTitles(commandText(question));
  return /^(?:别|不要|不用|不必|先别|请勿|禁止|如果|假如|假设|比如|例如|解释|如何|怎么|教我)|(?:是什么意思|怎么用|的例子|了吗|了没|是不是|有没有|多少[钱元]?|哪些|多少钱)[吗呢啊呀]?$|\b(?:don't|do not|how (?:do|can|to)|what (?:is|are)|example of|how much)\b/iu.test(text);
}

function singleAction(text: string) {
  return !informationalCommand(text) && !/[，,；;。\n]|然后|接着(?!(?:播|放)$)|顺便|并且|同时|再帮我|吗$|是否/u.test(outsideTitles(text));
}

function label(value: string) {
  const text = value.trim().replace(/^[:：]\s*/u, "");
  return /^(?:《([^》]+)》|「([^」]+)」|“([^”]+)”|"([^"]+)")$/u.exec(text)?.slice(1).find(Boolean) ?? text;
}

export type LocalCommand = { name: string; args: Record<string, unknown> };
const cmd = (name: string, args: Record<string, unknown> = {}): LocalCommand => ({ name, args });
const offsets: Record<string, number> = { 前天: -2, 昨天: -1, 今天: 0, 今日: 0, 明天: 1, 明日: 1, 后天: 2 };
const dayPattern = Object.keys(offsets).join("|");
const forDay = (day: string | undefined) => addDays(todayStr(), offsets[day ?? "今天"]);
const calendar = new RegExp("^(?:我)?(" + dayPattern + ")?(?:我)?(?:的)?(?:都)?(?:还有|有|还有没有|有没有)?(?:什么|啥|哪些|什么样的)?(?:日程|安排|行程|活动)(?:有哪些|有什么|是啥|是什么|有什么安排)?(?:吗|呢|呀|啊)?$", "u");
const freeTime = new RegExp("^(?:我)?(" + dayPattern + ")?(?:我)?(?:有空吗|什么时候有空|哪(?:些|个)时段有空|什么时间有空|有(?:哪些|什么)空档|空闲时段|空档)(?:呢)?$", "u");

export function localReadCommand(question: string): LocalCommand | undefined {
  const text = commandText(question).replace(/^(?:帮我)?(?:看看|查看|看一下|看下|查询|查一下|查查|查下|列出|列一下|告诉我)\s*/u, "").trim();
  const todoStatus = /^(?:我的)?(已完成|进行中|已取消|全部|未完成)(?:的)?(?:待办(?:事项)?|任务)(?:有哪些)?$/u.exec(text);
  if (/^(?:(?:你|点歌|放歌|播放音乐)(?:现在)?(?:支持|可以用|能用)?哪些(?:点歌|音乐|播放)?(?:平台|音源)|(?:点歌|播放|音乐)?(?:平台|音源)(?:有哪些|列表))$/u.test(text)) return cmd("list_music_sources");
  if (todoStatus) return cmd("query_todo", { status: todoStatus[1] });
  const report = /^(?:生成|汇总)?(?:我的)?(?:工作台)?(周报|月报|每周复盘|月度复盘)$/u.exec(text);
  if (report) return cmd("get_review_summary", { period: /月/.test(report[1]) ? "month" : "week" });
  if (/^(?:我的|当前)?(?:任务计划|计划进度|任务计划进度)(?:怎么样)?$/u.test(text)) return cmd("query_task_plan");
  const apps = /^(?:我的|工作台)?(常用)?应用(?:列表|目录|有哪些)?$/u.exec(text);
  if (apps) return cmd("search_apps", apps[1] ? { favorites: true } : {});
  const searchApp = /^(?:在)?应用(?:目录|列表)?(?:里|中)?(?:查找|搜索|找找|找)\s*(.+)$/u.exec(text);
  if (searchApp) return cmd("search_apps", { keyword: label(searchApp[1]) });
  if (/^(?:我的|当前|现在的?)?(?:播放队列|待播列表|接下来播什么)(?:里有(?:什么|哪些歌)|有哪些歌)?$/u.test(text)) return cmd("get_music_status", { view: "queue" });
  if (/^(?:我的|当前|现在的?)?(?:工作台设置|工作台偏好|主题设置)$/u.test(text)) return cmd("get_workbench_settings");
  const lists = /^(?:我(?:的|有)?|有哪些|所有)?(本地|综合)?歌单(?:列表|有哪些|有什么)?$/u.exec(text);
  if (lists) return cmd("list_music_playlists", { source: "local", ...(lists[1] ? { combined: lists[1] === "综合" } : {}) });
  const playlist = /^(?:我的)?(本地|综合)?歌单[「《“]([^」》”]+)[」》”](?:里有(?:什么歌|哪些歌)|的歌曲|的曲目)$/u.exec(text);
  if (playlist) return cmd("get_music_playlist", { source: "local", playlist_name: playlist[2], ...(playlist[1] ? { combined: playlist[1] === "综合" } : {}) });
  if (/^(?:我的|已保存的|最近的)?(?:长期)?记忆(?:列表|有哪些|有什么)?$/u.test(text)) return cmd("search_memory");
  const memory = /^(?:在)?(?:我的)?记忆(?:里|中)(?:查找|搜索|找找|找)\s*(.+)$/u.exec(text);
  if (memory) return cmd("search_memory", { 关键词: label(memory[1]) });
  const ledger = /^(?:我(?:的)?)?(今天|今日|昨天|前天|本月|这个月|最近)?(?:的)?(收入|支出|消费)?(?:流水|明细|账单|账本记录)(?:有哪些)?$/u.exec(text)
    ?? /^(今天|昨天|前天)(?:我)?(花了|赚了)(?:多少(?:钱)?)$/u.exec(text);
  if (ledger) {
    const [, period, kind] = ledger;
    const range = period === "本月" || period === "这个月" ? { start: todayStr().slice(0, 7) + "-01", end: todayStr() }
      : period && period !== "最近" ? { start: forDay(period), end: forDay(period) } : {};
    return cmd("query_transactions", { ...range, ...(kind ? { kind: kind === "收入" || kind === "赚了" ? "收入" : "支出" } : {}) });
  }
  const clues = /^(?:帮我)?(?:搜|找|查)(?:一下|找|搜)?(?:一首|首)?(歌名|标题|专辑名|歌手名)(?:里|中)?(?:包含|含有|带有|带|有)\s*(.{1,80}?)(?:的歌(?:曲)?)?$/u.exec(text);
  if (clues) return cmd("search_music", { query: label(clues[2]), source: "local", field: clues[1] === "歌手名" ? "artist" : clues[1] === "专辑名" ? "album" : "title" });
  const musicSearch = /^(?:在)?(?:本地)?曲库(?:里|中)?(?:搜索|搜一下|搜搜|搜|找一下|找找|查找|找)\s*[:：]?\s*(.+)$/u.exec(text)
    ?? /^(?:搜|找|查)(?:一下|一首|首)?(?:本地)?(?:歌曲|音乐)\s*[:：]?\s*(.+)$/u.exec(text);
  if (musicSearch) return cmd("search_music", { query: label(musicSearch[1]), source: "local" });
  const keywordQuery = /^(待办|任务|日程|行程)(?:里|中)?(?:有没有|包含|含有|搜索|搜|找找|查找|找)\s*(.+)$/u.exec(text);
  if (keywordQuery) {
    const keyword = label(keywordQuery[2]);
    return /待办|任务/u.test(keywordQuery[1]) ? cmd("query_todo", { keyword }) : cmd("query_schedule", { keyword, scope: "all" });
  }
  const agenda = calendar.exec(text);
  if (agenda) return cmd("query_schedule", { date: forDay(agenda[1]) });
  const free = freeTime.exec(text);
  if (free) return cmd("find_free_slot", { 日期: forDay(free[1]) });
  if (/^(?:我(?:的)?|目前|现在)?(?:都)?(?:还有|有)?(?:什么|哪些|啥)?(?:待办(?:事项|清单|列表)?|未完成的任务|没做完的(?:事|任务)|事(?:情)?(?:要做|没做完))(?:有哪些|有什么|呢|吗)?$/u.test(text)
    || /^(?:我)?(?:还)?有(?:什么|啥|哪些)(?:事|事情|任务)(?:还)?(?:没做|没做完|没完成|要做)(?:呢|吗)?$/u.test(text)) {
    return cmd("query_todo", { status: "未完成" });
  }
  if (/^(?:我(?:的)?)?(?:(?:本月|这个月|这月)(?:的)?)?(?:预算(?:情况|使用情况|还剩多少(?:钱)?|还有多少(?:钱)?|用(?:了)?多少)?|收支情况|开销如何)(?:呢|了)?$/u.test(text)
    || /^(?:我)?(?:本月|这个月|这月)(?:一共|总共)?(?:花了多少(?:钱)?|还剩多少预算|收支怎么样)$/u.test(text)) return cmd("get_budget_status");
  if (/^(?:现在|当前)?(?:放|播|播放|听)(?:的|的是|着的)(?:什么歌|哪首歌)$|^(?:这首歌叫什么|现在在放什么歌)$/u.test(text)) return cmd("get_music_status");
  if (/^(?:当前|现在)?(?:系统|电脑)?音量(?:是|为|有)?多少(?:呢)?$/u.test(text)) return cmd("get_windows_audio");
}

const digits = "零一二三四五六七八九";
const amountPattern = String.raw`(?:[0-9０-９]+(?:[.．][0-9０-９]{1,2})?|[零〇一二两三四五六七八九十百千万]+(?:点[零一二三四五六七八九]{1,2})?)`;
export function parseCommandNumber(raw: string) {
  const text = raw.normalize("NFKC").replace(/两/gu, "二").replace(/〇/gu, "零");
  if (/^\d/.test(text)) return Number(text);
  const [whole, fraction = ""] = text.split("点");
  let value = 0;
  if ([...whole].every(ch => digits.includes(ch))) {
    value = Number([...whole].map(ch => digits.indexOf(ch)).join(""));
  } else {
    // Treat ambiguous shorthand such as 一百二 as unspecified.
    if (!/^(?:(?:[一二三四五六七八九]千)?(?:零?[一二三四五六七八九]百)?(?:零?[一二三四五六七八九]?十)?(?:零?[一二三四五六七八九])?万)?(?:零?[一二三四五六七八九]千)?(?:零?[一二三四五六七八九]百)?(?:零?[一二三四五六七八九]?十)?(?:零?[一二三四五六七八九])?$/u.test(whole)
      || /[百千万][一二三四五六七八九]$/u.test(whole) || whole.startsWith("万")) return NaN;
    let digit = 0, section = 0;
    for (const ch of whole) {
      if (ch === "万") { value = (section + digit) * 10000; section = 0; digit = 0; }
      else if (ch === "千" || ch === "百" || ch === "十") { section += (digit || 1) * ({ 千: 1000, 百: 100, 十: 10 }[ch]); digit = 0; }
      else digit = digits.indexOf(ch);
    }
    value += section + digit;
  }
  return value + (fraction ? Number("0." + [...fraction].map(ch => digits.indexOf(ch)).join("")) : 0);
}

const expense = new RegExp("^(记一笔|记账|花了?|支出|消费|收入|赚了?|入账|收到)\\s*[:：]?\\s*[¥￥]?(" + amountPattern + ")\\s*(?:块钱|元钱|元|块|¥)?\\s*([^\\d\\s.．，。？！!？?]*)$", "u");
const categoryFirst = new RegExp("^(?:今天)?(.{1,24}?)(花了|花掉|付了|支出|到账|收入)\\s*[¥￥]?(" + amountPattern + ")\\s*(?:块钱|元钱|元|块)$", "u");
const budget = new RegExp("^(?:把|将)?(?:这个月的?|本月的?|月度)?预算(?:设置为|设置成|设为|设成|调到|改成|改为|定为|设到)\\s*[¥￥]?(" + amountPattern + ")\\s*(?:元|块钱|块)?$", "u");
const schedule = new RegExp("^(?:安排|加|添加|新建|建)(?:一个|个|一条|一场)?(?:日程|行程|会议)?\\s*[:：]?\\s*(" + dayPattern + ")\\s*(?:(上午|下午|晚上|早上|中午)\\s*)?(\\d{1,2}|[一二两三四五六七八九十]{1,3})(?:[:：](\\d{2})|[点时](半|\\d{1,2}分?)?)\\s*(?:的)?\\s*(.+)$", "u");
const playbackControls = [
  ["loop_all", /^(?:打开|开启|切换到|切换为|切到|改成|设置为)?列表循环$/u],
  ["loop_one", /^(?:打开|开启|切换到|切换为|切到|改成|设置为)?单曲循环$/u],
  ["pause", /^(?:暂停(?:播放|音乐|一下)?|把(?:音乐|歌)暂停(?:一下)?|先停一下音乐|停一下音乐)$/u],
  ["resume", /^(?:继续播放|接着放|接着播|恢复播放|继续放歌)$/u],
  ["next", /^(?:(?:现在|马上|立即)?(?:播放|放)?下一(?:首|曲)(?:歌)?|切歌|切(?:到|换到)?下一(?:首|曲)|跳过这首(?:歌)?|换下一首)$/u],
  ["previous", /^(?:(?:现在|马上|立即)?(?:播放|放)?上一(?:首|曲)(?:歌)?|切(?:到|换到)?上一(?:首|曲)|回到上一首)$/u],
] as const;

export function localWriteCommand(question: string): LocalCommand | undefined {
  const text = commandText(question);
  const byId = /^(完成|删除)(?:待办(?:事项)?|任务)\s*(?:「([^」]+)」|《([^》]+)》|“([^”]+)”)\s*(?:[·，,]\s*)?ID\s*[:：]?\s*([\w-]+)$/iu.exec(text);
  if (byId) return cmd(byId[1] === "完成" ? "complete_todo" : "delete_todo", { 标题: byId[2] ?? byId[3] ?? byId[4], id: byId[5] });
  if (!singleAction(text)) return;
  const memory = /^(?:请)?(?:记住|记着)[：:\s]*(.+)$/u.exec(text);
  if (memory) return cmd("save_memory", { 内容: memory[1] });
  const shortcut = /^打开(?:一下)?(?:Windows\s*|系统)?(播放器|快捷待办|快捷日程|快捷记账|蓝牙设置|声音设置|网络设置|显示设置|通知设置)$/iu.exec(text);
  if (shortcut) {
    const targets: Record<string, string> = { 播放器: "player", 快捷待办: "quick_todo", 快捷日程: "quick_schedule", 快捷记账: "quick_expense", 蓝牙设置: "windows_bluetooth", 声音设置: "windows_sound", 网络设置: "windows_network", 显示设置: "windows_display", 通知设置: "windows_notifications" };
    return cmd("open_desktop_shortcut", { target: targets[shortcut[1]] });
  }
  const app = /^(?:打开|启动)(?:工作台)?应用\s*[：:]?\s*(.+)$/u.exec(text);
  if (app) return cmd("open_catalog_app", { name: label(app[1]) });
  const createList = /^(?:创建|新建|建)(?:一个|个)?(综合|本地)?歌单\s*[：:]?\s*(.+)$/u.exec(text);
  if (createList) return cmd("edit_music_playlist", { action: "create", name: label(createList[2]), combined: createList[1] === "综合" });
  const playList = /^播放(?:我的)?(本地|综合)?歌单\s*[：:]?\s*(.+)$/u.exec(text);
  if (playList) return cmd("play_music_playlist", { source: "local", playlist_name: label(playList[2]), ...(playList[1] ? { combined: playList[1] === "综合" } : {}) });
  const mute = /^(?:把|将)?(?:电脑|系统)(?:音量|声音)?(取消静音|解除静音|静音)$/u.exec(text);
  if (mute) return cmd("set_windows_audio", { muted: mute[1] === "静音" });
  const toggle = /^(开启|打开|关闭)(减少透明(?:效果)?|播放岛)$/u.exec(text);
  if (toggle) return cmd("set_workbench_setting", { key: toggle[2] === "播放岛" ? "player_dock" : "reduce_transparency", value: toggle[1] === "关闭" ? "off" : "on" });
  const create = /^(?:建|创建|新建|新增|添加|加|记)(?:一个|一条|个|条)?(?:待办(?:事项)?|任务)\s*[:：]?\s*(.+)$/u.exec(text);
  const intoList = /^(?:把|将)(.+?)(?:加入|加到|放进|列入|记到)(?:我的)?(?:待办(?:事项|清单|列表)?|任务清单)(?:里|中)?$/u.exec(text);
  if (create || intoList) {
    const title = label((create ?? intoList)![1]);
    if (title && !/^(?:清单|列表|有哪些|有什么|了吗|了没)$/u.test(title)) return cmd("create_todo", { 标题: title });
  }
  const completed = /^(?:把|将)(.+?)(?:标(?:记)?(?:为|成)已?完成|从待办(?:清单)?(?:里|中)?勾掉)$/u.exec(text)
    ?? /^(?:勾掉|勾选完成|完成)(?:待办(?:事项)?|任务)\s*[:：]?\s*(.+)$/u.exec(text);
  if (completed) return cmd("complete_todo", { 标题: label(completed[1]) });
  const removed = /^(?:删除|删掉|移除)(?:待办(?:事项)?|任务)\s*[:：]?\s*(.+)$/u.exec(text)
    ?? /^(?:把|将)(.+?)从(?:我的)?待办(?:清单|列表)?(?:里|中)?(?:删掉|删除|移除)$/u.exec(text);
  if (removed) return cmd("delete_todo", { 标题: label(removed[1]) });
  const target = budget.exec(text);
  if (target && Number.isFinite(parseCommandNumber(target[1]))) return cmd("set_budget", { 金额: parseCommandNumber(target[1]) });
  const moneyText = text.replace(/^(?:记一笔|记一下|记下)[：:\s]*(?=.+(?:花了|付了|到账|收入|支出))/u, "");
  const dated = /^(今天|今日|昨天|前天)\s*(.+)$/u.exec(moneyText);
  const entry = dated?.[2] ?? moneyText;
  const first = categoryFirst.exec(entry), last = expense.exec(entry);
  if (first || last) {
    const [verb, raw, category] = first ? [first[2], first[3], first[1]] : last!.slice(1);
    const amount = parseCommandNumber(raw);
    if (Number.isFinite(amount) && amount > 0 && !/昨天|前天|上周|上月|去年|明天|预计|打算|如果|是不是|有没有|[0-9¥￥]/u.test(category)) {
      return cmd("add_txn", { 类型: /^(?:收到|收入|赚了?|入账|到账)$/u.test(verb) ? "收入" : "支出", 金额: amount, 分类: category.trim() || "其他", ...(dated ? { 日期: forDay(dated[1]) } : {}) });
    }
  }
  const span = /^(?:安排|添加|新建)(?:一个|一场)?(?:日程|行程)?\s*(今天|今日|明天|明日|后天)\s*(?:全天|([01]?\d|2[0-3]):([0-5]\d)\s*(?:到|至|[-～~])\s*([01]?\d|2[0-3]):([0-5]\d))\s*(?:的)?\s*(.+)$/u.exec(text);
  if (span) {
    const [, day, startHour, startMinute, endHour, endMinute, title] = span;
    return cmd("create_schedule", { 标题: label(title), 日期: forDay(day), ...(startHour
      ? { 开始时间: startHour.padStart(2, "0") + ":" + startMinute, 结束时间: endHour.padStart(2, "0") + ":" + endMinute }
      : { 全天: true }) });
  }
  const event = schedule.exec(text);
  if (event) {
    const [, day, period, hourText, minuteText, afterHour, subject] = event;
    let hour = parseCommandNumber(hourText);
    const minute = minuteText ? Number(minuteText) : afterHour === "半" ? 30 : Number(afterHour?.replace("分", "") ?? 0);
    if (hour > 23 || minute > 59 || period && (hour < 1 || hour > 12) || !Number.isFinite(hour)) return;
    if (period && /下午|晚上|中午/u.test(period) && hour < 12) hour += 12;
    if (period === "晚上" && hour === 12 && parseCommandNumber(hourText) === 12) return;
    if (/^(?:到|至|[-–~～])|点|[:：]\d{2}/u.test(subject)) return;
    return cmd("create_schedule", { 标题: label(subject), 日期: forDay(day), 开始时间: [hour, minute].map(n => String(n).padStart(2, "0")).join(":") });
  }
  const seek = /^(?:把|将)?(?:播放进度|播放器|音乐)(?:跳转到|跳到|调到|设为)\s*(?:(\d{1,3})[:：]([0-5]\d)|(\d{1,5})秒)$/u.exec(text);
  if (seek) return cmd("control_music", { action: "seek", value: seek[3] ? Number(seek[3]) : 60 * Number(seek[1]) + Number(seek[2]) });
  for (const [action, pattern] of playbackControls) if (pattern.test(text)) return cmd("control_music", { action });
  const volume = /^(?:把|将)?(系统|电脑|播放器|音乐)?音量(?:设置为|调到|改成|设为|调成)\s*([0-9０-９]{1,3})\s*[%％]?$/u.exec(text);
  if (volume && Number(volume[2].normalize("NFKC")) <= 100) {
    const value = Number(volume[2].normalize("NFKC"));
    return volume[1] === "播放器" || volume[1] === "音乐" ? cmd("control_music", { action: "volume", value }) : cmd("set_windows_audio", { volume: value });
  }
  if (/^(?:打开|开启|设置|切换到|切到|换成)(?:深色|暗色|夜间)(?:主题|模式)$/u.test(text)) return cmd("set_workbench_setting", { key: "theme", value: "dark" });
  if (/^(?:打开|开启|设置|切换到|切到|换成)(?:浅色|亮色|日间)(?:主题|模式)$/u.test(text)) return cmd("set_workbench_setting", { key: "theme", value: "light" });
}
