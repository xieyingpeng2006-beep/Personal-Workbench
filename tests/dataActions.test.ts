import { describe, it, expect, vi } from "vitest";
import { clearAndReload } from "../src/lib/dataActions";

describe("clear and reload", () => {
  it("does not reload until the clear promise resolves", async () => {
    let resolve!: () => void;
    const clear = new Promise<void>((done) => { resolve = done; });
    const reload = vi.fn();
    const pending = clearAndReload(() => clear, reload);
    await Promise.resolve();
    expect(reload).not.toHaveBeenCalled();
    resolve();
    await pending;
    expect(reload).toHaveBeenCalledOnce();
  });

  it("never reloads on clear failure", async () => {
    const reload = vi.fn();
    await expect(clearAndReload(() => Promise.reject(new Error("disk full")), reload)).rejects.toThrow("disk full");
    expect(reload).not.toHaveBeenCalled();
  });
});
