import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => ({
  default: { get: () => ({ execute: vi.fn().mockRejectedValue(new Error("preloaded pool unavailable")) }) },
}));

it("A11: report save must reject when the database is unavailable", async () => {
  vi.resetModules();
  const { saveReport } = await import("../src/lib/db");
  await expect(saveReport({ type: "week", title: "audit", content: "synthetic", created_at: 0 })).rejects.toThrow("preloaded pool unavailable");
});
