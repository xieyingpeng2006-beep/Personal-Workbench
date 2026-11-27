import { expect, it } from "vitest";
import { platformPlaylistCommand } from "../src/lib/localAgent";
import { localReadCommand, localWriteCommand } from "../src/lib/agentCommands";
import { executeAgentQuery } from "../src/lib/agentQueries";
import { planAgentMutation } from "../src/lib/agentMutations";
import { addDays, money, todayStr, type AppState } from "../src/lib/types";
import { playbackMatches, indexLibraryTrack, libraryQuery } from "../src/lib/music/librarySearch";
import type { LibraryTrack } from "../src/lib/music/library";

const track = (title: string, artist: string, album = ""): LibraryTrack => ({
  id: title + artist, title, artists: [artist], album, availability: "available",
  canonical_path: "D:/fixture/" + title + ".flac", duration_ms: null, lyric_path: null,
});

it("finds partial information across fields and keeps same-title artists distinct", () => {
  const gem = track("11", "G.E.M. 邓紫棋", "T.I.M.E.");
  const jane = track("一个人想着一个人", "曾沛慈");
  const rows = [track("11", "队长"), track("1.1", "G.E.M. 邓紫棋"), gem, jane];
  for (const name of ["邓紫棋", "鄧紫棋", "GEM", "紫棋"]) expect(playbackMatches(rows, "11", name)).toEqual([gem]);
  expect(playbackMatches(rows, "想着一个人", "沛慈")).toEqual([jane]);
  expect(playbackMatches(rows, "想着一个人", "邓紫棋")).toEqual([]);
  expect(rows.map(indexLibraryTrack).filter(libraryQuery("time GEM"))[0]?.track).toBe(gem);
  expect(rows.map(indexLibraryTrack).filter(libraryQuery("邓紫棋11")).map(row => row.track)).toEqual([gem]);
  expect(rows.map(indexLibraryTrack).filter(libraryQuery("fixture"))).toEqual([]);
});

it("reads partial agenda and task titles and previews unambiguous writes", () => {
  expect(localReadCommand("帮我在曲库里找找 GEM 11")?.args.query).toBe("GEM 11");
  expect(localReadCommand("待办里有没有周报")?.args.keyword).toBe("周报");
  expect(localReadCommand("日程里找考试")?.args.keyword).toBe("考试");
  expect(localWriteCommand("麻烦把交报告加入我的待办清单")?.args).toEqual({ 标题: "交报告" });
  expect(localWriteCommand("午饭花了三十元")?.args).toEqual({ 类型: "支出", 金额: 30, 分类: "午饭" });
  expect(localWriteCommand("安排明天下午三点半交报告")?.args.开始时间).toBe("15:30");
  expect(localWriteCommand("下一首")?.args.action).toBe("next");
  for (const question of ["别添加待办报告", "如何删除待办报告", "支出一百二元", "如果午饭花了三十元"]) expect(localWriteCommand(question)).toBeUndefined();
});

it("keeps exact IDs on a disambiguated write and totals all matching ledger rows", async () => {
  expect(localWriteCommand("完成待办「周报」，ID item-2")?.args).toEqual({ 标题: "周报", id: "item-2" });
  const day = todayStr();
  expect(localReadCommand("今天花了多少钱")).toEqual({ name: "query_transactions", args: { start: day, end: day, kind: "支出" } });
  const txn: AppState["txn"] = Array.from({ length: 22 }, (_, index) => ({
    id: String(index), 类型: "支出", 金额: 10, 分类: "餐饮", 账户: "现金", 日期: day, 备注: "午饭",
  }));
  const state: AppState = { txn: [...txn, { ...txn[0], id: "old", 日期: "2000-01-01" }], schedule: [], todo: [], accounts: [], settings: { budget: 0, reduceTransparency: false, taskFile: "" } };
  const result = await executeAgentQuery(state, "query_transactions", { start: day, end: day, keyword: "午饭" }, "chat", "test");
  expect(result.result).toContain("共 22 笔");
  expect(result.result).toContain("支出 " + money(220));
  expect(result.result.split("午饭")).toHaveLength(21);
  expect(result.result).not.toContain("2000-01-01");
});

it("preserves the requested ledger date and schedule duration from speech to storage", () => {
  const state: AppState = { txn: [], todo: [], schedule: [], accounts: [], settings: { budget: 100, reduceTransparency: false, taskFile: "" } };
  const expense = localWriteCommand("记一笔昨天午饭花了30元")!;
  expect(expense?.args.日期).toBe(addDays(todayStr(), -1));
  expect(planAgentMutation(state, expense.name, expense.args).next.txn[0]).toMatchObject({ 分类: "午饭", 金额: 30, 日期: expense.args.日期 });
  for (const [request, fields] of [
    ["安排明天09:30到11:00项目会", { 开始时间: "09:30", 结束时间: "11:00", 全天: false }],
    ["安排明天全天出差", { 开始时间: "", 结束时间: "", 全天: true }],
  ] as const) {
    const event = localWriteCommand(request)!;
    expect(planAgentMutation(state, event.name, event.args).next.schedule[0]).toMatchObject(fields);
  }
  for (const amount of [null, "", false, []]) expect(() => planAgentMutation(state, "set_budget", { 金额: amount })).toThrow();
});

it("routes named playlist operations to the exact platform and parses an absolute seek", () => {
  expect(platformPlaylistCommand("我的QQ音乐歌单有哪些")).toEqual({ name: "list_music_playlists", args: { source: "qqmusic" } });
  expect(platformPlaylistCommand("在酷狗播放歌单《通勤》")).toEqual({ name: "play_music_playlist", args: { source: "kugou", playlist_name: "通勤" } });
  expect(platformPlaylistCommand("网易云歌单《通勤》里有哪些歌")?.name).toBe("get_music_playlist");
  expect(platformPlaylistCommand("如何播放QQ音乐歌单")).toBeUndefined();
  expect(localWriteCommand("播放进度跳到1:30")).toEqual({ name: "control_music", args: { action: "seek", value: 90 } });
});
