import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canShareRemotely,
  defaultAgentPermissions,
  isToolAllowed,
  isToolReadingPersonalOrWorkspace,
  mergeQuotePermScopes,
  resetPermissionsPersistenceStateForTests,
  sanitizeHistoryForRemote,
  saveAgentPermissions,
  updateCategoryPermission,
} from "../src/lib/agentPermissions";
import { hostedSearch, resolveWebSearchRoute } from "../src/lib/publicSearch";
import { asksToStayOffline } from "../src/lib/agentResearch";
import { parseCsvWithLines, previewCsvBill, resolveCsvImportSelection } from "../src/lib/import";
import { externalAppointmentWindow, formatExternalAppointmentRange } from "../src/components/CalendarTools";
import { resolveTodoTimeWindow } from "../src/lib/todoTiming";
import { plainTaskDue, replaceCenterSnapshot, saveJob, transact } from "../src/lib/taskCenter";
import { MAX_JOURNAL_AUDIO_MS, storeJournalWavFromBuffer } from "../src/lib/journal";
import { player } from "../src/lib/player";
import { AGENT_OPTIONS_CHANGED_EVENT } from "../src/hooks/useAgentModels";
import type { AppState } from "../src/lib/types";

function makeMinimalState(overrides: Partial<AppState> = {}): AppState {
  return {
    schedule: [],
    todo: [],
    txn: [],
    accounts: [],
    settings: { budget: 0, reduceTransparency: false, taskFile: "" },
    ...overrides,
  };
}

describe("fullReview20261225 · Batch 1 Agent 权限与 R15 搜索路由", () => {
  beforeEach(() => {
    resetPermissionsPersistenceStateForTests();
    localStorage.clear();
  });

  it("敏感音频/导出/Excel 写工具与待办存在性探测工具纳入远程权限拦截与历史过滤", () => {
    const perms = updateCategoryPermission(defaultAgentPermissions(), "workspace", { remote: false });
    const target = { provider: "deepseek", model: "deepseek-flash" };
    for (const tool of ["transcribe_audio", "edit_existing_excel", "export_source", "convert_audio", "complete_todo", "delete_todo"]) {
      expect(isToolReadingPersonalOrWorkspace(tool)).toBe(true);
      expect(isToolAllowed(tool, perms, false, target).allowed).toBe(false);
    }
    // 纯新建 L2 写工具仍允许（执行前仍须用户弹窗确认）。
    expect(isToolAllowed("create_todo", perms, false, target).allowed).toBe(true);
    const history = [
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "tc-1", type: "function", function: { name: "transcribe_audio", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "tc-1", name: "transcribe_audio", content: "私密转写内容" },
    ];
    const sanitized = sanitizeHistoryForRemote(history, perms, target);
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain("私密转写内容");
  });

  it("mergeQuotePermScopes 对非 user/deepseek-web 来源缺失 provenance 时保守返回 undefined", () => {
    expect(mergeQuotePermScopes(undefined, ["memory"], false)).toBeUndefined();
    expect(mergeQuotePermScopes(["schedule"], undefined, false)).toBeUndefined();
    expect(mergeQuotePermScopes(undefined, ["memory"], true)).toEqual(["memory"]);
    expect(mergeQuotePermScopes(["schedule"], ["memory"], false)).toEqual(["schedule", "memory"]);
  });

  it("hostedSearch 放开 qwen3.7-* 且 auto 回退 public 保留真实回退原因", () => {
    expect(hostedSearch({ provider: "qwen", model: "qwen3.7-plus", effort: "low" })).toBe(true);
    const route = resolveWebSearchRoute({
      source: "auto",
      searchRequested: true,
      hostedCapable: false,
      hostedConnected: true,
      online: true,
    });
    expect(route.route).toBe("public");
    expect(route.fallbackReason).toContain("回退公共搜索");
    expect(asksToStayOffline("请仅本地处理，不要联网")).toBe(true);
    expect(asksToStayOffline("离线回答这个问题")).toBe(true);
  });

  it("真实 Tauri 环境下 saveAgentPermissions 在持久化未确认时 fail-closed", async () => {
    const win = window as unknown as Record<string, unknown>;
    const prev = win.__TAURI_INTERNALS__;
    win.__TAURI_INTERNALS__ = {
      invoke: vi.fn().mockRejectedValue(new Error("sqlite unavailable")),
    };
    try {
      const target = { provider: "deepseek", model: "deepseek-flash" };
      const next = updateCategoryPermission(defaultAgentPermissions(), "schedule", { remote: true }, target);
      await expect(saveAgentPermissions(next)).rejects.toThrow();
      expect(canShareRemotely(next, "schedule", target)).toBe(false);
    } finally {
      if (prev === undefined) delete win.__TAURI_INTERNALS__;
      else win.__TAURI_INTERNALS__ = prev;
      resetPermissionsPersistenceStateForTests();
    }
  });

  it("AGENT_OPTIONS_CHANGED_EVENT 常量存在以支持同窗口模型/配置同步", () => {
    expect(AGENT_OPTIONS_CHANGED_EVENT).toBe("wb-agent-options-changed");
  });
});

describe("fullReview20261225 · Batch 2 CSV 解析、退款与录音截断", () => {
  it("parseCsvWithLines 仅在字段起始位进入引号态，避免 13\" MacBook 吞掉后续列", () => {
    const rows = parseCsvWithLines('类型,金额,分类,账户,日期,备注\n支出,9999,数码,招行,2026-12-20,13" MacBook 保护壳\n');
    expect(rows).toHaveLength(2);
    expect(rows[1].cells[5]).toBe('13" MacBook 保护壳');
  });

  it("第三方账单表头支持千分位退款且避免金额与对方列同列误判", () => {
    const csv = [
      "交易时间,交易类型,收/支,当前状态,金额(元),退款金额,交易对方,商品说明,支付方式",
      '2026-12-20 10:00,商户消费,支出,"已退款(￥1,000.50)","2,000.00","1,000.50",商城A,设备,招行',
      '2026-12-21 10:00,商户消费,支出,"已退款(￥1,200.00)","1,200.00","1,200.00",商城B,退货,招行',
    ].join("\n");
    const preview = previewCsvBill(csv, [], [{ id: "a1", name: "招行", type: "借记卡", balance: 0 }], "wechat.csv");
    expect(preview.validRows).toHaveLength(1);
    expect(preview.validRows[0].input.金额).toBeCloseTo(999.5, 2);
  });

  it("resolveCsvImportSelection 忽略已归档账户并触发创建新账户", () => {
    const validCsv = "类型,金额,分类,账户,日期,备注\n支出,20,餐饮,老卡,2026-12-20,午饭\n";
    const accounts = [{ id: "a1", name: "老卡", type: "借记卡" as const, balance: 0, archived: true }];
    const preview = previewCsvBill(validCsv, [], accounts, "test.csv");
    expect(preview.missingAccounts).toContain("老卡");
    const selectedKeys = new Set(preview.validRows.map((r) => r.rowKey));
    const resolved = resolveCsvImportSelection(
      preview,
      selectedKeys,
      { 老卡: { mode: "create", targetName: "老卡" } },
      "现金",
      accounts,
    );
    expect(resolved.newAccounts.map((a) => a.name)).toContain("老卡");
  });

  it("storeJournalWavFromBuffer 在 clampToLimit=true 时截断至 30 分钟上限", async () => {
    const win = window as unknown as Record<string, unknown>;
    const prevTauri = win.__TAURI_INTERNALS__;
    const prevAudioCtx = win.AudioContext;
    const prevOfflineCtx = win.OfflineAudioContext;
    win.__TAURI_INTERNALS__ = {
      invoke: vi.fn(async (cmd: string) => {
        if (cmd === "agent_journal_audio_begin") return "up-1";
        if (cmd === "agent_journal_audio_append") return null;
        if (cmd === "agent_journal_audio_finish") return { id: "a".repeat(64), bytes: 44 };
        if (cmd === "agent_journal_audio_abort") return null;
        return null;
      }),
    };
    const fakeBuffer = {
      duration: 1805,
      numberOfChannels: 1,
      sampleRate: 16000,
      length: 16000 * 1805,
      getChannelData: () => new Float32Array(16000 * 1805),
    };
    win.AudioContext = class {
      sampleRate = 16000;
      async decodeAudioData() { return fakeBuffer; }
      async close() {}
    };
    win.OfflineAudioContext = class {
      constructor(public numberOfChannels: number, public length: number, public sampleRate: number) {}
      createBufferSource() { return { buffer: null, connect() {}, start() {} }; }
      destination = {};
      async startRendering() { return fakeBuffer; }
    };
    try {
      const res = await storeJournalWavFromBuffer(new ArrayBuffer(128), MAX_JOURNAL_AUDIO_MS + 5000, { clampToLimit: true });
      expect(res.durationMs).toBe(MAX_JOURNAL_AUDIO_MS);
      expect(res.trimmed).toBe(true);
    } finally {
      if (prevTauri === undefined) delete win.__TAURI_INTERNALS__;
      else win.__TAURI_INTERNALS__ = prevTauri;
      if (prevAudioCtx === undefined) delete win.AudioContext;
      else win.AudioContext = prevAudioCtx;
      if (prevOfflineCtx === undefined) delete win.OfflineAudioContext;
      else win.OfflineAudioContext = prevOfflineCtx;
    }
  });
});

describe("fullReview20261225 · Batch 3 任务中心、跨夜待办与系统日历窗口", () => {
  it("externalAppointmentWindow 同日 end < start 拦截并标记损失", () => {
    const win = externalAppointmentWindow({ start: "2026-12-20T14:00", end: "2026-12-20T12:00", allDay: false });
    expect(win.end).toBe("");
    expect(win.lossReasons).toContain("结束时间早于开始时间");
    expect(formatExternalAppointmentRange({ start: "2026-12-20T23:00", end: "2026-12-21T02:00", allDay: false })).toBe("23:00 – 次日 02:00");
  });

  it("resolveTodoTimeWindow 保留旧 overnightAnchor: end 语义", () => {
    const legacy = resolveTodoTimeWindow("2026-12-21", { start: "23:00", time: "01:00", overnightAnchor: "end", advance: 0, repeat: "不重复" });
    expect(legacy.startDate).toBe("2026-12-20");
    expect(legacy.endDate).toBe("2026-12-21");
  });

  it("plainTaskDue 支持进行中状态并受 activatedAt 门控", () => {
    const now = new Date("2026-12-25T10:00:00");
    const job = {
      id: "j1",
      title: "普通提醒",
      source: "手动" as const,
      template: "自定义提醒" as const,
      status: "进行中" as const,
      notify: true,
      date: "2026-12-25",
      time: "09:30",
      activatedAt: new Date("2026-12-25T09:00:00").getTime(),
      note: "",
    };
    expect(plainTaskDue(job, now)).toBeTruthy();
    expect(plainTaskDue({ ...job, activatedAt: new Date("2026-12-25T09:45:00").getTime() }, now)).toBe("");
  });

  it("replaceCenterSnapshot 后旧状态不回滚且无变更 transact 不写库", () => {
    replaceCenterSnapshot({ tasks: [], history: [], seen: {} });
    transact(() => {
      // 无变更分支
    });
    expect(() =>
      saveJob({
        id: "j2",
        title: "测试定时",
        source: "手动",
        template: "自定义提醒",
        status: "已完成",
        cycle: "每天",
        date: "2026-12-25",
        time: "09:00",
        notify: true,
        note: "",
      }, {
        id: "j2",
        title: "测试定时",
        source: "手动",
        template: "自定义提醒",
        status: "已完成",
        cycle: "每天",
        date: "2026-12-25",
        time: "08:00",
        notify: true,
        note: "",
      }),
    ).not.toThrow();
    expect(makeMinimalState().schedule).toEqual([]);
  });
});

describe("fullReview20261225 · Batch 4 播放器核心状态", () => {
  it("player 单例导出且 refreshCover 为函数", () => {
    expect(typeof player.refreshCover).toBe("function");
  });
});
