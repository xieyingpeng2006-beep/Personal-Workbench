import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as db from "../src/lib/db";
import { AgentSessionHistory } from "../src/components/AgentSessionHistory";

describe("fullReviewUi20261225 · AgentSessionHistory 删除前记忆读取锁定与重试", () => {
  it("读取关联记忆失败时禁用确认删除并提供重试读取按钮", async () => {
    const spy = vi.spyOn(db, "listSessionMemoriesByIds")
      .mockRejectedValueOnce(new Error("read failed"))
      .mockResolvedValueOnce([]);
    const remove = vi.fn().mockResolvedValue(undefined);
    const current = { id: "s1", mode: "chat" as const, title: "测试会话", updated: Date.now(), pinned: false, count: 1 };
    try {
      render(
        <AgentSessionHistory
          current={current}
          sessions={[current]}
          disabled={false}
          refresh={async () => {}}
          select={async () => {}}
          create={async () => {}}
          edit={async () => {}}
          remove={remove}
          copy={async () => {}}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "历史会话" }));
      fireEvent.click(await screen.findByRole("button", { name: "会话操作 测试会话" }));
      fireEvent.click(screen.getByRole("button", { name: "删除" }));
      const retry = await screen.findByRole("button", { name: "重试读取" });
      const confirmBtn = screen.getByRole("button", { name: "确认删除" }) as HTMLButtonElement;
      expect(confirmBtn.disabled).toBe(true);
      fireEvent.click(retry);
      await waitFor(() => expect(confirmBtn.disabled).toBe(false));
      fireEvent.click(confirmBtn);
      await waitFor(() => expect(remove).toHaveBeenCalledWith(["s1"], "keep", []));
    } finally {
      spy.mockRestore();
    }
  });
});
