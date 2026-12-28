import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatTodoDuration,
  timing,
  todoDurationMinutes,
  todoEndTimeForDuration,
  todoLocation,
  toScheduleDraftFromTodo,
  toTodoDraftFromSchedule,
} from "../src/lib/todoTiming";
import { chineseLunarInfo } from "../src/lib/lunar";
import {
  applyLibraryCustomOrder,
  favoriteHeartColor,
  loadLibraryOrder,
  loadMusicFavorites,
  loadPlayCounts,
  loadRecentPlays,
  moveLibraryOrder,
  recordTrackPlay,
  removeMusicFavorites,
  toggleMusicFavorite,
} from "../src/lib/music/favorites";
import { sortMusicItems } from "../src/lib/music/sort";
import { ScheduleView } from "../src/components/views/ScheduleView";
import { TimelineView } from "../src/components/views/TimelineView";
import { FinanceView } from "../src/components/views/FinanceView";
import { AgentPermissionsSettings } from "../src/components/AgentPermissionsSettings";
import { MusicSortPopover } from "../src/components/music/MusicSortPopover";
import { LocalPlaylistPage } from "../src/components/music/LocalPlaylistPage";
import { MusicSourceIcon } from "../src/components/music/MusicPlatformIcon";
import { parseQqPlaylistId } from "../src/components/music/PlatformPlaylists";
import { player } from "../src/lib/player";
import { todayStr, type AppState, type ScheduleEvent, type Song, type TodoItem } from "../src/lib/types";

const sampleState = (): AppState => {
  const today = todayStr();
  return {
    schedule: [
      { id: "s1", 标题: "软工答辩彩排", 日期: today, 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "教学楼 B204", 备注: "带演示机", remind: true },
    ],
    todo: [
      {
        id: "t1",
        标题: "提交终稿论文",
        优先级: "P0",
        截止日期: today,
        状态: "待办",
        备注: "双面打印",
        parent_id: "",
        focus: true,
        timing: { time: "15:00", start: "14:00", advance: 15, repeat: "不重复", location: "图书馆三楼打印室" },
      },
      {
        id: "t2",
        标题: "核对代码仓库",
        优先级: "P2",
        截止日期: today,
        状态: "已完成",
        备注: "",
        parent_id: "",
        focus: false,
      },
    ],
    txn: [],
    accounts: [],
    settings: { budget: 2000, reduceTransparency: false, taskFile: "" },
  };
};

describe("安卓同步：待办地点/互转、日程24h联动、权限迁移与音乐增强", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    player.clearQueue("local");
    player.clearQueue("mixed");
  });

  it("待办支持地点字段（含无日期待办）、时长计算与日程无损互转", () => {
    const locOnly = timing({ time: "", advance: null, repeat: "不重复", location: "  图书馆二楼  " }, "");
    expect(locOnly?.location).toBe("图书馆二楼");
    expect(todoLocation({ timing: locOnly })).toBe("图书馆二楼");

    const ranged = timing({ start: "14:00", time: "15:30", advance: 10, repeat: "不重复", location: "会议室A" }, "2026-12-21");
    expect(todoDurationMinutes(ranged)).toBe(90);
    expect(formatTodoDuration(90)).toBe("1 小时 30 分钟");
    expect(todoEndTimeForDuration("09:00", 90)).toBe("10:30");

    const todo: TodoItem = {
      id: "t1",
      标题: "小组评审",
      优先级: "P1",
      截止日期: "2026-12-21",
      状态: "待办",
      备注: "带原型",
      parent_id: "",
      focus: false,
      timing: ranged,
    };
    const schedDraft = toScheduleDraftFromTodo(todo);
    expect(schedDraft).toMatchObject({
      date: "2026-12-21",
      start: "14:00",
      end: "15:30",
      allDay: false,
      title: "小组评审",
      location: "会议室A",
      note: "带原型",
    });

    const event: ScheduleEvent = {
      id: "s1",
      标题: "架构汇报",
      日期: "2026-12-22",
      开始时间: "09:30",
      结束时间: "11:00",
      全天: false,
      地点: "主楼 301",
      备注: "准备PPT",
      remind: true,
    };
    const todoDraft = toTodoDraftFromSchedule(event);
    expect(todoDraft).toMatchObject({
      date: "2026-12-22",
      start: "09:30",
      dueTime: "11:00",
      title: "架构汇报",
      location: "主楼 301",
      note: "准备PPT",
    });
  });

  it("日程视图双击日期直达 24h 时间表，并展示农历干支信息条", () => {
    const today = todayStr();
    const onOpenTimelineDay = vi.fn();
    render(
      <ScheduleView
        state={sampleState()}
        calCursor={new Date(today + "T12:00:00")}
        calSelected={today}
        setCalCursor={vi.fn()}
        setCalSelected={vi.fn()}
        openModal={vi.fn()}
        removeRecord={vi.fn()}
        moveEvent={vi.fn()}
        onOpenTimelineDay={onOpenTimelineDay}
        showToast={vi.fn()}
      />,
    );
    const lunar = chineseLunarInfo(today, today);
    expect(lunar.relativeLabel).toBe("今天");
    expect(screen.getByText(lunar.summary)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /在 24h 表查看/ }));
    expect(onOpenTimelineDay).toHaveBeenCalledWith(today);
  });

  it("24h 时间表融合当日待办、展示地点与实时「待办/已完成」角标并支持返回日历", () => {
    const today = todayStr();
    const state = sampleState();
    const onOpenCalendar = vi.fn();
    const toggleTodo = vi.fn();
    render(
      <TimelineView
        today={today}
        selected={today}
        events={state.schedule}
        todos={state.todo}
        onSelectDate={vi.fn()}
        openModal={vi.fn()}
        onCreate={vi.fn()}
        onCreateTodo={vi.fn()}
        toggleTodo={toggleTodo}
        removeRecord={vi.fn()}
        onOpenCalendar={onOpenCalendar}
        showToast={vi.fn()}
      />,
    );
    expect(screen.getByText("软工答辩彩排")).toBeTruthy();
    expect(screen.getByText("提交终稿论文")).toBeTruthy();
    expect(screen.getByText("图书馆三楼打印室")).toBeTruthy();
    expect(screen.getByText("核对代码仓库")).toBeTruthy();
    expect(screen.getAllByText("待办").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("已完成")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "完成待办：提交终稿论文" }));
    expect(toggleTodo).toHaveBeenCalledWith("t1");

    fireEvent.click(screen.getByRole("button", { name: /日历/ }));
    expect(onOpenCalendar).toHaveBeenCalledWith(today);
  });

  it("设置页独立渲染 Agent 助手权限与隐私面板并可切换本机/远程权限", async () => {
    render(<AgentPermissionsSettings showToast={vi.fn()} />);
    expect(screen.getByText("Agent 助手权限与隐私")).toBeTruthy();
    const scheduleLocal = screen.getByLabelText("日程与空档 本机读取") as HTMLInputElement;
    expect(scheduleLocal.checked).toBe(true);
    fireEvent.click(scheduleLocal);
    await waitFor(() => expect(scheduleLocal.checked).toBe(false));
  });

  it("音乐收藏分色、起播计数排序、一次性插播与队列拖拽重排正常", () => {
    const neteaseSong: Song = { id: "n1", name: "晴天", artist: "周杰伦", album: "叶惠美", pic: "", durationMs: 269000, source: "netease" };
    const qqSong: Song = { id: "q1", name: "光年之外", artist: "邓紫棋", album: "光年之外", pic: "", durationMs: 235000, source: "qqmusic" };
    const localSong: Song = { id: "l1", name: "夜曲", artist: "周杰伦", album: "十一月的萧邦", pic: "", durationMs: 226000, source: "local" };

    expect(favoriteHeartColor("netease", false)).toBe("#E60026");
    expect(favoriteHeartColor("kugou", false)).toBe("#007ACC");
    expect(favoriteHeartColor("qqmusic", false)).toBe("#22B56E");
    expect(favoriteHeartColor("local", false)).toBe("#6A1320");

    expect(toggleMusicFavorite(neteaseSong)).toBe(true);
    expect(toggleMusicFavorite(qqSong)).toBe(true);
    expect(loadMusicFavorites().map(f => f.song.id)).toEqual(["q1", "n1"]);
    removeMusicFavorites(["n1:bad", "netease:n1"]);
    expect(loadMusicFavorites().map(f => f.song.id)).toEqual(["q1"]);

    recordTrackPlay(qqSong);
    recordTrackPlay(qqSong);
    recordTrackPlay(localSong);
    const counts = loadPlayCounts();
    const sorted = sortMusicItems([localSong, qqSong, neteaseSong], "most-played", {
      title: s => s.name,
      artist: s => s.artist,
      durationMs: s => s.durationMs,
      playCount: s => counts[`${s.source}:${s.id}`] ?? 0,
    });
    expect(sorted[0].id).toBe("q1");

    // 队列拖拽调序与一次性插播
    player.queue = [localSong, { ...localSong, id: "l2", name: "稻香" }];
    player.index = 0;
    const insertedAt = player.insertOneShot([qqSong], true);
    expect(insertedAt).toBe(1);
    expect(player.mixedQueue).toBe(true);
    expect(player.queue.map(s => s.id)).toEqual(["l1", "q1", "l2"]);
    expect(player.isOneShot(player.queue[1])).toBe(true);

    act(() => {
      player.moveQueueItem(2, 1, "mixed");
    });
    expect(player.queue.map(s => s.id)).toEqual(["l1", "l2", "q1"]);
    expect(player.index).toBe(0);
  });

  it("本地曲库自定义顺序、最近播放、QQ歌单链接解析、随机三态与APP本地图标正常", () => {
    const t1 = { id: "a", title: "A" };
    const t2 = { id: "b", title: "B" };
    const t3 = { id: "c", title: "C" };
    const ordered = applyLibraryCustomOrder([t1, t2, t3], ["c", "a"]);
    // 未保存的 b 置前，其余按保存序 c -> a
    expect(ordered.map(x => x.id)).toEqual(["b", "c", "a"]);

    moveLibraryOrder(["b", "c", "a"], new Set(["a"]), "top");
    expect(loadLibraryOrder()).toEqual(["a", "b", "c"]);
    moveLibraryOrder(["a", "b", "c"], new Set(["a"]), "bottom");
    expect(loadLibraryOrder()).toEqual(["b", "c", "a"]);

    const s1: Song = { id: "l1", name: "晴天", artist: "周杰伦", album: "", pic: "", durationMs: 240000, source: "local" };
    recordTrackPlay(s1);
    expect(loadRecentPlays().map(r => r.song.id)).toEqual(["l1"]);

    expect(parseQqPlaylistId("https://y.qq.com/n/ryqq/playlist/8834567890")).toBe("8834567890");
    expect(parseQqPlaylistId("分享歌单：https://i.y.qq.com/n2/m/share/details/taoge.html?id=123456789")).toBe("123456789");
    expect(parseQqPlaylistId("987654321")).toBe("987654321");
    expect(parseQqPlaylistId("invalid")).toBeNull();

    // 三态播放模式循环
    player.mode = "all";
    player.toggleMode();
    expect(player.mode).toBe("one");
    player.toggleMode();
    expect(player.mode).toBe("shuffle");
    player.toggleMode();
    expect(player.mode).toBe("all");

    // 本地音源图标使用 APP 图标
    const { container } = render(<MusicSourceIcon source="local" size={16} />);
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe("/hourchord.png");
  });

  it("酷狗式排序浮层与歌单详情操作列及单曲三点菜单、快速筛选工作正常", () => {
    const onSelect = vi.fn();
    const onEditManual = vi.fn();
    render(
      <MusicSortPopover
        mode="default"
        showEditManual
        onSelect={onSelect}
        onEditManual={onEditManual}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "选择排序方式" }));
    expect(screen.getByRole("dialog", { name: "选择排序方式" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    expect(onEditManual).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "选择排序方式" }));
    fireEvent.click(screen.getByText("按播放次数（高→低）"));
    expect(onSelect).toHaveBeenCalledWith("most-played");

    cleanup();

    const onMoveDirection = vi.fn();
    const onRemove = vi.fn();
    const s1: Song = { id: "1", name: "光年之外", artist: "G.E.M. 邓紫棋", album: "摩天动物园", pic: "", durationMs: 235000, source: "local" };
    const s2: Song = { id: "2", name: "晴天", artist: "周杰伦", album: "叶惠美", pic: "", durationMs: 269000, source: "netease" };
    render(
      <LocalPlaylistPage
        playlist={{ id: "pl1", name: "测试综合单", track_count: 2, combined: true }}
        items={[
          { id: "row1", song: s1, valid: true, reason: null },
          { id: "row2", song: s2, valid: true, reason: null },
        ]}
        loading={false}
        busy={false}
        error=""
        notice=""
        sort="saved"
        sortMode="default"
        actions={<button type="button">重命名</button>}
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onPlay={vi.fn()}
        onOneShot={vi.fn()}
        onRemove={onRemove}
        onSort={vi.fn()}
        onSortModeChange={vi.fn()}
        onMoveDirection={onMoveDirection}
        onReorder={vi.fn()}
        onSavedOrder={vi.fn()}
        batch={false}
        onToggleBatch={vi.fn()}
        onEnterManualEdit={vi.fn()}
        checked={new Set()}
        onCheck={vi.fn()}
        onRemoveBatch={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /自定义排序/ })).toBeTruthy();
    expect(screen.getByText("歌单设置")).toBeTruthy();

    // 打开第二首歌曲的更多操作三点菜单并点击置顶
    fireEvent.click(screen.getByRole("button", { name: "更多歌曲操作 晴天" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "置顶" }));
    expect(onMoveDirection).toHaveBeenCalledWith(["row2"], "top", false);

    // 快速筛选歌单内歌曲
    fireEvent.change(screen.getByLabelText("筛选歌单内歌曲"), { target: { value: "邓紫棋" } });
    expect(screen.getByText("光年之外")).toBeTruthy();
    expect(screen.queryByText("晴天")).toBeNull();
  });

  it("资金页支持月度预算弹窗修改与统一居中确认删除账户", async () => {
    const state = sampleState();
    state.accounts = [{ id: "acc1", name: "招行储蓄卡", type: "借记卡", balance: 5000, archived: false }];
    const setBudget = vi.fn();
    const removeAccount = vi.fn();
    render(
      <FinanceView
        state={state}
        qType="支出"
        setQType={vi.fn()}
        txnCat="全部"
        setTxnCat={vi.fn()}
        createRecord={vi.fn()}
        removeRecord={vi.fn()}
        createAccount={vi.fn()}
        updateAccount={vi.fn()}
        removeAccount={removeAccount}
        setBudget={setBudget}
        showToast={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /设置预算/ }));
    const input = screen.getByLabelText("月度预算金额");
    fireEvent.change(input, { target: { value: "3500" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "保存预算" }));
    });
    expect(setBudget).toHaveBeenCalledWith(3500);

    fireEvent.click(screen.getByRole("button", { name: "删除账户 招行储蓄卡" }));
    expect(screen.getByText("删除账户？")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    expect(removeAccount).toHaveBeenCalledWith("acc1");
  });
});
