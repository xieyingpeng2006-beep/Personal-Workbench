import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentSessionHistory } from "../src/components/AgentSessionHistory";
import { AgentProfileSettings } from "../src/components/AgentProfileSettings";
import { DEFAULT_AGENT_PROFILE } from "../src/lib/agentProfile";
import { defaultAgentPermissions, saveAgentPermissions, updateCategoryPermission } from "../src/lib/agentPermissions";
import * as db from "../src/lib/db";

vi.mock("../src/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/db")>();
  return {
    ...actual,
    listMemoryPage: vi.fn(),
    listSessionMemoriesByIds: vi.fn(),
    setMemoryRemoteShare: vi.fn(),
    deleteMemory: vi.fn(),
    saveMemory: vi.fn(),
    editMemory: vi.fn(),
    revokeAllMemoryRemoteShares: vi.fn(),
  };
});

describe("W2 UI：记忆分页筛选与删会话保留/联删交互", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("删除会话前展示关联记忆数量与列表，默认传 keep，勾选联删后传 delete", async () => {
    vi.mocked(db.listSessionMemoriesByIds).mockResolvedValue([
      { id: "m1", content: "我在会话中记住的偏好A", created_at: 10, scope: "chat", source_session_id: "s1", origin: "session" },
      { id: "m2", content: "我在会话中记住的偏好B", created_at: 20, scope: "chat", source_session_id: "s1", origin: "session" },
    ]);
    const remove = vi.fn().mockResolvedValue(undefined);
    const current = { id: "s1", mode: "chat" as const, title: "讨论项目", updated: Date.now() };
    render(
      <AgentSessionHistory
        current={current}
        sessions={[current]}
        disabled={false}
        refresh={vi.fn().mockResolvedValue(undefined)}
        select={vi.fn().mockResolvedValue(undefined)}
        create={vi.fn().mockResolvedValue(undefined)}
        edit={vi.fn().mockResolvedValue(undefined)}
        remove={remove}
        copy={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "历史会话" }));
    fireEvent.click(await screen.findByRole("button", { name: "会话操作 讨论项目" }));
    fireEvent.click(screen.getByRole("button", { name: "删除" }));

    expect(await screen.findByText(/关联 2 条会话记忆/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "查看关联记忆" }));
    expect(screen.getByText("我在会话中记住的偏好A")).toBeTruthy();

    // 默认保留模式
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "确认删除" })); });
    expect(remove).toHaveBeenCalledWith(["s1"], "keep", []);

    // 再次打开并选择联删
    fireEvent.click(screen.getByRole("button", { name: "会话操作 讨论项目" }));
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await screen.findByText(/关联 2 条会话记忆/);
    fireEvent.click(screen.getByLabelText(/同时删除这 2 条关联会话记忆/));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "确认删除" })); });
    expect(remove).toHaveBeenLastCalledWith(["s1"], "delete", []);
  });

  it("记忆管理支持分页翻页、筛选与敏感条目拦截、逐条确认共享", async () => {
    const target = { provider: "deepseek", model: "deepseek-flash", modelName: "DeepSeek-V4.1-Flash" };
    await saveAgentPermissions(updateCategoryPermission(defaultAgentPermissions(), "memory", { remote: true }, target));
    vi.mocked(db.listMemoryPage).mockImplementation(async (filter) => ({
      items: filter.page === 2
        ? [{ id: "m-old", content: "第 151 条历史记忆", created_at: 1, category: "工作", origin: "session", source_session_id: null, share_remote: 0, share_meta: null }]
        : [
            { id: "m-safe", content: "我习惯先看结论", created_at: 200, category: "偏好", origin: "manual", source_session_id: null, share_remote: 0, share_meta: null },
            { id: "m-sec", content: "token: sk-abcdef1234567890abcdef", created_at: 199, category: "通用", origin: "manual", source_session_id: null, share_remote: 0, share_meta: null },
          ],
      total: 151,
      page: filter.page ?? 1,
      pageSize: 25,
      totalPages: 7,
    }));
    vi.mocked(db.setMemoryRemoteShare).mockResolvedValue(undefined);

    render(<AgentProfileSettings profile={DEFAULT_AGENT_PROFILE} initialTab="memory" activeTarget={target} onClose={vi.fn()} />);
    expect(await screen.findByText("共 151 条 · 第 1 / 7 页")).toBeTruthy();
    expect(screen.getByText("敏感拦截 · 仅本机")).toBeTruthy();

    // 逐条确认共享
    fireEvent.click(screen.getByRole("button", { name: "允许远程共享" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "确认共享给当前模型" })); });
    expect(db.setMemoryRemoteShare).toHaveBeenCalledWith("m-safe", "chat", true, expect.stringContaining("deepseek-flash"));

    // 翻页查看旧记录
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    await waitFor(() => expect(screen.getByText("第 151 条历史记忆")).toBeTruthy());
    expect(screen.getByText("会话确认（独立保留）")).toBeTruthy();
  });

  it("R13：删会话保留记忆时说明可见范围，并对每条仍共享的记忆逐一确认是否继续", async () => {
    vi.mocked(db.listSessionMemoriesByIds).mockResolvedValue([
      { id: "m-shared-1", content: "共享给当前模型的第一条偏好", created_at: 10, scope: "chat", source_session_id: "s1", origin: "session", share_remote: 1, share_meta: "{}" },
      { id: "m-shared-2", content: "共享给当前模型的第二条偏好", created_at: 20, scope: "chat", source_session_id: "s1", origin: "session", share_remote: 1, share_meta: "{}" },
    ]);
    vi.mocked(db.setMemoryRemoteShare).mockResolvedValue(undefined);
    const remove = vi.fn().mockResolvedValue(undefined);
    const current = { id: "s1", mode: "chat" as const, title: "共享记忆会话", updated: Date.now() };
    render(
      <AgentSessionHistory
        current={current}
        sessions={[current]}
        disabled={false}
        refresh={vi.fn().mockResolvedValue(undefined)}
        select={vi.fn().mockResolvedValue(undefined)}
        create={vi.fn().mockResolvedValue(undefined)}
        edit={vi.fn().mockResolvedValue(undefined)}
        remove={remove}
        copy={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "历史会话" }));
    fireEvent.click(await screen.findByRole("button", { name: "会话操作 共享记忆会话" }));
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    expect(await screen.findByText(/成为当前模式（Chat \/ Work）下所有新会话都可读取的独立记忆/)).toBeTruthy();
    expect(screen.getByText(/逐条确认是否继续共享/)).toBeTruthy();

    // 默认均未勾选继续共享：确认删除前逐条撤回，再执行保留记忆的会话删除
    fireEvent.click(screen.getByLabelText(/继续允许远程共享：共享给当前模型的第一条偏好/));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "确认删除" })); });
    expect(db.setMemoryRemoteShare).toHaveBeenCalledTimes(1);
    expect(db.setMemoryRemoteShare).toHaveBeenCalledWith("m-shared-2", "chat", false, null);
    expect(remove).toHaveBeenCalledWith(["s1"], "keep", ["m-shared-1"]);
  });
});
