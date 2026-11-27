import { expect, it } from "vitest";
import { autoChatCapability, displayLocalQuery, fitLocalMessages, localPlaybackRequest, localPlaybackRequests, localReplyLanguage, localTools, requestedMusicSource } from "../src/lib/localAgent";
import { TOOL_DEFS } from "../src/lib/tools";
import { DESKTOP_TOOLS } from "../src/lib/agentDesktop";
import { inspectToolOutput, readableAssistantText } from "../src/lib/agentToolOutput";

it("keeps a local search offline and recognizes explicit online requests", () => {
  expect(autoChatCapability("搜一下我今天的待办", [])).toBeUndefined();
  expect(autoChatCapability("不要联网，搜一下我今天的待办", [])).toBeUndefined();
  expect(autoChatCapability("请帮我联网找一下官方公告", [])).toBe("web");
  expect(autoChatCapability("Please use the API for this request", [])).toBe("api");
});

it("compacts old local turns without breaking the active tool result", () => {
  const old = Array.from({ length: 20 }, (_, index) => [
    { role: "user", content: `${index} ${"old text ".repeat(350)}` },
    { role: "assistant", content: "Earlier answer" },
  ]).flat();
  const active = [
    { role: "user", content: "What are my tasks?" },
    { role: "assistant", content: null, tool_calls: [{ id: "task", function: { name: "query_todo", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "task", content: "Submit report" },
  ];
  const result = fitLocalMessages({ role: "system", content: "help" }, [...old, ...active], [], 4096);
  expect(result.compacted).toBe(true);
  expect(result.tooLong).toBe(false);
  expect(result.messages.slice(-3)).toMatchObject(active);
  expect(old).toHaveLength(40);
});

it("keeps a long current request intact and reports that it does not fit", () => {
  const text = "附件原文".repeat(3500);
  const result = fitLocalMessages({ role: "system", content: "help" }, [{ role: "user", content: text }], [], 4096);
  expect(result.tooLong).toBe(true);
  expect(result.messages[1].content).toBe(text);
});

it("loads local tools for English and Chinese instructions", () => {
  for (const prompt of ["Remind me to submit the report tomorrow", "明天提醒我交报告"]) {
    const names = localTools(TOOL_DEFS, prompt, 4096, false).map(tool => tool.function.name);
    expect(names).toContain("create_todo");
    expect(names).not.toContain("get_budget_status");
  }
  expect(localTools(TOOL_DEFS, "What is on my to-do list?", 4096, false).map(tool => tool.function.name)).toEqual(["query_todo"]);
});

it("offers the relevant local tools even with a 2K context", () => {
  const tools = [...TOOL_DEFS, ...DESKTOP_TOOLS];
  const names = (q: string) => localTools(tools, q, 2048, false).map(tool => tool.function.name);
  for (const [q, required] of [
    ["把这首歌加入我的歌单", ["list_music_playlists", "search_music", "edit_music_playlist"]],
    ["播放我的综合歌单", ["list_music_playlists", "play_music_playlist"]],
    ["把播放岛关闭", ["set_workbench_setting"]],
    ["打开蓝牙设置", ["open_desktop_shortcut"]],
    ["记住我希望简短回复", ["save_memory"]],
    ["查找账本里的午餐支出", ["query_transactions"]],
  ] as const) expect(names(q)).toEqual(expect.arrayContaining([...required]));
  expect(names("如何删除歌单")).not.toContain("edit_music_playlist");
  expect(names("我的记忆有哪些")).not.toContain("save_memory");
  expect(localPlaybackRequest("播放队列")).toBeUndefined();
});

it("keeps bilingual record titles from changing the user's requested reply language", () => {
  expect(localReplyLanguage("List the tasks like 「本地模型验收」")).toBe("en");
  expect(localReplyLanguage("用中文回答：What is on my list?")).toBe("zh");
  expect(localReplyLanguage("看看今天的待办，用英文回答")).toBe("en");
});

it("keeps named online sources in both the request and the offered tool schema", () => {
  for (const [q, source] of [
    ["播放《晴天》，用 QQ Music", "qqmusic"], ["用QQ放晴天", "qqmusic"],
    ["用酷狗音乐搜索并播放《晴天》", "kugou"], ["播放一首 KuGou Music 上的《晴天》", "kugou"],
  ]) {
    expect(localPlaybackRequests(q)).toEqual([{ title: "晴天", source }]);
    const tool = localTools(DESKTOP_TOOLS, q, 2048, false).find(item => item.function.name === "search_music");
    expect(tool?.function.parameters).toMatchObject({ properties: { source: { enum: [source] } } });
  }
  expect(localPlaybackRequests("播放《我在酷狗》")).toEqual([{ title: "我在酷狗" }]);
});

it("answers a plain lookup with the authoritative record values and keeps synthesis separate", () => {
  expect(displayLocalQuery("query_todo", "What is on my to-do list? Answer in English.")).toBe(true);
  expect(displayLocalQuery("query_todo", "先查待办，然后按紧急程度帮我分析")).toBe(false);
});

it("recognizes a bare song title without intercepting playlist and playback controls", () => {
  expect(localPlaybackRequest("播放晴天")).toEqual({ title: "晴天" });
  expect(localPlaybackRequest("放一首11")).toEqual({ title: "11" });
  expect(localPlaybackRequest("帮我放一首邓紫棋的11")).toEqual({ title: "11", artist: "邓紫棋" });
  expect(localPlaybackRequest("播放下一首")).toBeUndefined();
  expect(localPlaybackRequest("播放我的歌单")).toBeUndefined();
  expect(localPlaybackRequest("换一首邓紫棋的11")).toEqual({ title: "11", artist: "邓紫棋" });
  expect(localPlaybackRequest("帮我切首《雨季》")).toEqual({ title: "雨季" });
  expect(localPlaybackRequest("换一首歌")).toBeUndefined();
});

it("withholds split and malformed tool tags while preserving Markdown examples", () => {
  expect(inspectToolOutput("正在查询\n<tool_ca", true)).toEqual({ visible: "正在查询\n", hasToolMarkup: false });
  expect(inspectToolOutput("正在查询\n<tool_call>\n<function=play_music>\n<parameter=note", true))
    .toEqual({ visible: "正在查询", hasToolMarkup: true });
  expect(inspectToolOutput("<parameter=note").hasToolMarkup).toBe(true);
  expect(inspectToolOutput("<tool_cal").hasToolMarkup).toBe(true);
  const example = "工具示例 `<tool_call>`：\n\n~~~xml\n<parameter=source>\n~~~\n\n数字 1 < 2。";
  expect(readableAssistantText(example)).toBe(example);
});

it("preserves local playback intent across conversational paraphrases", () => {
  expect(localPlaybackRequest("那放一首曾沛慈的雨季")).toEqual({ title: "雨季", artist: "曾沛慈" });
  expect(localPlaybackRequest("再加一首曾沛慈的一个人想着一个人")).toEqual({ title: "一个人想着一个人", artist: "曾沛慈", placement: "queue" });
  expect(localPlaybackRequest("下一首放邓紫棋的龙卷风")).toEqual({ title: "龙卷风", artist: "邓紫棋", placement: "next" });
  expect(localPlaybackRequest("不要放邓紫棋的11")).toBeUndefined();
});

it("separates ordered song requests while retaining punctuation within a title or an artist credit", () => {
  expect(localPlaybackRequests("帮我放一首邓紫棋的11，一首队长的11")).toEqual([{ artist: "邓紫棋", title: "11" }, { artist: "队长", title: "11" }]);
  expect(localPlaybackRequests("先播放队长、黄礼格的11，再播放《你好，世界》")).toEqual([{ artist: "队长、黄礼格", title: "11" }, { title: "你好，世界" }]);
  expect(localPlaybackRequests("播放《你好，世界》和《龙卷风》")).toEqual([{ title: "你好，世界" }, { title: "龙卷风" }]);
  expect(localPlaybackRequests("播放《雨季》，然后把《11》排到下一首")).toBeUndefined();
});

it("recognizes an absolute insertion with immediate playback and a relative insertion without playback", () => {
  expect(localPlaybackRequests("现在把曾沛慈的一个人想着一个人放在第二首，然后马上播放这一首")).toEqual([
    { artist: "曾沛慈", title: "一个人想着一个人", placement: 2, playNow: true },
  ]);
  expect(localPlaybackRequests("插入《雨季》到第 2 首")).toEqual([{ title: "雨季", placement: 2 }]);
  expect(localPlaybackRequests("把《雨季》插入播放队列的第３首")).toEqual([{ title: "雨季", placement: 3 }]);
  expect(localPlaybackRequests("把曾沛慈的雨季排到下一首")).toEqual([{ artist: "曾沛慈", title: "雨季", placement: "next" }]);
});

it("preserves the explicit platform, singer and position in online playback commands", () => {
  expect(localPlaybackRequests("帮我再网易云中放一首李荣浩的麻雀")).toEqual([{ title: "麻雀", artist: "李荣浩", source: "netease" }]);
  expect(localPlaybackRequests("在酷狗放一首邓紫棋的自由的你放在第二首")).toEqual([{ title: "自由的你", artist: "邓紫棋", source: "kugou", placement: 2 }]);
  expect(localPlaybackRequests("播放QQ音乐上的《麻雀》")).toEqual([{ title: "麻雀", source: "qqmusic" }]);
  expect(requestedMusicSource("解释为什么在酷狗找不到这首歌")).toBeUndefined();
});

it("makes every registered local business and desktop tool available for its intent at 2K", () => {
  const tools = [...TOOL_DEFS, ...DESKTOP_TOOLS];
  const prompts = [
    "生成本月复盘", "创建待办", "完成待办", "删除待办", "查询日程", "添加日程", "什么时候有空闲",
    "预算设置为300", "记账支出100元", "账本明细", "记住我的偏好", "我有哪些记忆", "任务计划进度",
    "打开应用", "打开声音设置", "设置系统音量", "将主题改成深色", "支持哪些音乐平台", "播放音乐",
    "暂停播放音乐", "insert a song into the queue", "新建歌单", "播放歌单", "在酷狗复制歌单",
  ];
  const offered = new Set(prompts.flatMap(prompt => localTools(tools, prompt, 2048, false).map(tool => tool.function.name)));
  expect(tools.map(tool => tool.function.name).filter(name => !offered.has(name))).toEqual([]);
});
