import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LockScreen } from "../src/components/LockScreen";
import * as lock from "../src/lib/lock";

afterEach(() => {
  cleanup();
  lock.clearLockConfig();
});

it("masks the password on submit and verifies once while a check is pending", async () => {
  lock.saveLockConfig({ enabled: true, hash: "fixture-hash" });
  let finish!: (hash: string) => void;
  const hashPassword = vi.spyOn(lock, "hashPassword").mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const onUnlock = vi.fn();
  render(<LockScreen onUnlock={onUnlock} />);

  const input = screen.getByLabelText<HTMLInputElement>("启动口令");
  expect(document.activeElement).toBe(input);
  const form = input.form!;
  fireEvent.change(input, { target: { value: "demo" } });
  fireEvent.click(screen.getByRole("button", { name: "显示口令" }));
  expect(input.type).toBe("text");
  expect(hashPassword).not.toHaveBeenCalled();

  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(input.type).toBe("password");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "正在验证…" }).disabled).toBe(true);
  expect(hashPassword).toHaveBeenCalledExactlyOnceWith("demo");
  await act(async () => finish("fixture-hash"));
  expect(onUnlock).toHaveBeenCalledTimes(1);
});

it("announces verification failures and restores the input for a retry", async () => {
  lock.saveLockConfig({ enabled: true, hash: "fixture-hash" });
  vi.spyOn(lock, "hashPassword").mockResolvedValueOnce("incorrect").mockRejectedValueOnce(new Error("unavailable"));
  const onUnlock = vi.fn();
  render(<LockScreen onUnlock={onUnlock} />);

  const input = screen.getByLabelText<HTMLInputElement>("启动口令");
  fireEvent.change(input, { target: { value: "wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "解锁" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("口令有误，请重试。"));
  expect(input.value).toBe("");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(input);

  fireEvent.change(input, { target: { value: "retry" } });
  expect(screen.getByRole("status").textContent).toBe("");
  fireEvent.submit(input.form!);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("暂时无法验证口令，请重试。"));
  expect(input.value).toBe("retry");
  expect(document.activeElement).toBe(input);
  expect(onUnlock).not.toHaveBeenCalled();
});
