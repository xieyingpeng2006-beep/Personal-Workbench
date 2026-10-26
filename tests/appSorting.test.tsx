import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SortableApps } from "../src/components/navigation/SortableApps";
import type { AppEntry } from "../src/lib/apps";

const items: AppEntry[] = ["First", "Long wrapped application", "Third"].map((name, i) => ({ id: String(i), name, category: "AI", target: name }));
let frames: Map<number, FrameRequestCallback>, serial: number;
beforeEach(() => {
  frames = new Map(); serial = 0;
  vi.stubGlobal("PointerEvent", class extends MouseEvent { pointerId = 1; pointerType = "mouse"; });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++serial, callback); return serial; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const i = Number(this.dataset.appId || 0);
    const top = this.classList.contains("nav") ? 0 : [40, 84, 156][i];
    const height = this.classList.contains("nav") ? 260 : [44, 72, 44][i];
    return { x: 0, y: top, left: 0, right: 200, top, bottom: top + height, height, width: 200, toJSON() {} };
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function tick() { act(() => { const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn(16)); }); }
function setup(reorder = vi.fn(() => true)) {
  const launch = vi.fn();
  const result = render(<nav className="nav"><SortableApps items={items} onReorder={reorder} onLaunch={launch} /></nav>);
  return { ...result, launch, reorder };
}
function drag() {
  fireEvent.pointerDown(screen.getByRole("button", { name: "First", exact: true }), { button: 0, clientX: 60, clientY: 60 });
  fireEvent.pointerMove(window, { clientX: 60, clientY: 180 }); tick();
}
it("does no writes while moving, commits once on drop and suppresses the trailing launch click", () => {
  const { reorder, launch } = setup(); drag();
  expect(reorder).not.toHaveBeenCalled();
  expect(document.querySelector(".is-dragged")).not.toBeNull();
  fireEvent.pointerUp(window, { clientX: 60, clientY: 180 });
  expect(reorder).toHaveBeenCalledExactlyOnceWith("0", "2");
  fireEvent.click(screen.getByRole("button", { name: "First", exact: true }));
  expect(launch).not.toHaveBeenCalled(); expect(frames.size).toBe(0);
});
it.each(["escape", "cancel", "blur", "outside", "unmount"])("cancels on %s without persisting or leaving a frame loop", mode => {
  const { reorder, unmount } = setup(); drag();
  if (mode === "escape") fireEvent.keyDown(window, { key: "Escape" });
  if (mode === "cancel") fireEvent.pointerCancel(window);
  if (mode === "blur") fireEvent.blur(window);
  if (mode === "outside") fireEvent.pointerUp(window, { clientX: 300, clientY: 180 });
  if (mode === "unmount") unmount();
  expect(reorder).not.toHaveBeenCalled(); expect(frames.size).toBe(0);
  expect(document.querySelector(".is-dragged")).toBeNull();
});
it("keeps ordinary clicks and tiny movements as launches", () => {
  const { launch, reorder } = setup(); const button = screen.getByRole("button", { name: "First", exact: true });
  fireEvent.pointerDown(button, { button: 0, clientX: 60, clientY: 60 });
  fireEvent.pointerMove(window, { clientX: 61, clientY: 62 });
  fireEvent.pointerUp(window, { clientX: 61, clientY: 62 }); fireEvent.click(button);
  expect(launch).toHaveBeenCalledExactlyOnceWith(items[0]); expect(reorder).not.toHaveBeenCalled();
});
it("restores transforms and announces a failed save", () => {
  setup(vi.fn(() => false)); drag(); fireEvent.pointerUp(window, { clientX: 60, clientY: 180 });
  expect(screen.getByRole("status").textContent).toContain("保存失败");
  expect(Array.from(document.querySelectorAll<HTMLElement>(".sortable-app")).every(node => !node.style.transform)).toBe(true);
});
it("supports keyboard sorting on the handle without launching", () => {
  const { launch, reorder } = setup();
  fireEvent.keyDown(screen.getByRole("button", { name: "调整First顺序" }), { key: "ArrowDown" });
  expect(reorder).toHaveBeenCalledExactlyOnceWith("0", "1"); expect(launch).not.toHaveBeenCalled();
  expect(screen.getByRole("status").textContent).toContain("第 2 项");
});
