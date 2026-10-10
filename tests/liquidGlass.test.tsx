import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { glassScales, lensVector } from "../src/lib/liquidGlass";
import LiquidGlassPreview from "../src/components/dev/LiquidGlassPreview";
import { LiquidGlass } from "../src/components/ui/LiquidGlass";

it("leaves the flat centre untouched and bends opposite edges symmetrically", () => {
  expect(lensVector(192.5, 85, 385, 170, 85)).toEqual({ x: 0, y: 0, rim: 0 });
  const top = lensVector(192.5, 1, 385, 170, 85), bottom = lensVector(192.5, 169, 385, 170, 85);
  expect(top.x).toBe(0); expect(top.y).toBeLessThan(-.9);
  expect(bottom.y).toBeCloseTo(-top.y); expect(bottom.rim).toBeCloseTo(top.rim);
  const left = lensVector(1, 85, 385, 170, 85), right = lensVector(384, 85, 385, 170, 85);
  expect(left.x).toBeLessThan(-.9); expect(right.x).toBeCloseTo(-left.x); expect(left.y).toBe(0);
});

it("follows curved normals for tall and wide capsules without distorting their centre", () => {
  const corner = lensVector(18, 10, 80, 440, 40);
  expect(corner.x).toBeLessThan(0); expect(corner.y).toBeLessThan(0);
  expect(Math.hypot(corner.x, corner.y)).toBeLessThanOrEqual(1);
  expect(lensVector(40, 220, 80, 440, 999).rim).toBe(0);
  expect(lensVector(192.5, 30, 385, 170, 85).rim).toBe(0);
});

it("turns off RGB separation independently and bounds invalid material parameters", () => {
  const plain = glassScales(3, 0, 170), split = glassScales(3, 1, 170);
  expect(plain.red).toBe(plain.green); expect(plain.blue).toBe(plain.green);
  expect(split.red - split.green).toBe(2); expect(split.green - split.blue).toBe(2);
  expect(glassScales(0, 0, 170)).toEqual({ red: 0, green: 0, blue: 0 });
  expect(glassScales(NaN, Infinity, 170)).toEqual(split);
  expect(glassScales(100, 100, 170).red).toBeLessThanOrEqual(156);
});

class Observer {
  static all: Observer[] = [];
  disconnect = vi.fn(); observe = vi.fn();
  constructor(readonly callback: ResizeObserverCallback) { Observer.all.push(this); }
}
let width = 385, height = 170;
let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  width = 385; height = 170; Observer.all = []; frames = [];
  history.replaceState(null, "", "/");
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => { frames.push(callback); return frames.length; }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn(),
  }) as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,map");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.getElementById("root")?.remove(); });

it("gives instances unique filters, updates a resized lens and disposes geometry observers", () => {
  const view = render(<><LiquidGlass>One</LiquidGlass><LiquidGlass>Two</LiquidGlass></>);
  const filters = view.container.querySelectorAll("filter");
  expect(filters.length).toBe(2); expect(filters[0].id).not.toBe(filters[1].id);
  expect(filters[0].getAttribute("width")).toBe("385");
  expect(view.container.querySelectorAll("feColorMatrix").length).toBe(6);
  width = 80; height = 440;
  act(() => { Observer.all[0].callback([], Observer.all[0] as unknown as ResizeObserver); frames.splice(0).forEach(callback => callback(1)); });
  expect(view.container.querySelector("filter")?.getAttribute("width")).toBe("80");
  view.unmount();
  expect(Observer.all.every(observer => observer.disconnect.mock.calls.length === 1)).toBe(true);
  expect(cancelAnimationFrame).toHaveBeenCalled();
});

it("keeps the workbench mounted and restores focus/inert/scroll when the preview closes", () => {
  const root = document.createElement("div"); root.id = "root"; document.body.append(root);
  const portal = document.createElement("div"); document.body.append(portal);
  let mounts = 0;
  function Workbench() { useEffect(() => { mounts++; }, []); return <div>Workbench</div>; }
  const audio = vi.fn(); vi.stubGlobal("Audio", audio);
  render(<><Workbench /><LiquidGlassPreview /></>, { container: root });
  const entry = screen.getByRole("button", { name: /液态玻璃预览/ }); entry.focus();
  fireEvent.click(entry);
  expect(screen.getByRole("dialog")).toBeTruthy(); expect(root.inert).toBe(true);
  expect(portal.inert).toBe(true);
  expect(document.body.style.overflow).toBe("hidden");
  expect([...screen.getByRole("navigation", { name: "liquid 示例侧栏" }).querySelectorAll("svg")].every(icon => icon.children.length > 0)).toBe(true);
  fireEvent.change(screen.getByRole("slider", { name: "扭曲" }), { target: { value: "4" } });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "返回工作台" }));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull(); expect(root.inert).toBe(false);
  expect(portal.inert).toBe(false); portal.remove();
  expect(document.body.style.overflow).not.toBe("hidden"); expect(document.activeElement).toBe(entry);
  expect(mounts).toBe(1); expect(audio).not.toHaveBeenCalled();
});

it("synchronizes scrolling per comparison and resets controls without touching other scenes", () => {
  render(<LiquidGlassPreview />); fireEvent.click(screen.getByRole("button", { name: /液态玻璃预览/ }));
  const capsule = screen.getByRole("region", { name: "385 × 170 胶囊对比" });
  const backgrounds = capsule.querySelectorAll<HTMLElement>(".lg-scene-scroll");
  backgrounds[0].scrollTop = 160; fireEvent.scroll(backgrounds[0]);
  expect(backgrounds[1].scrollTop).toBe(160);
  expect(screen.getByRole("region", { name: "80 × 440 侧边栏对比" }).querySelector(".lg-scene-scroll")?.scrollTop).toBe(0);
  fireEvent.change(screen.getByRole("slider", { name: "色差" }), { target: { value: "0" } });
  const channels = within(capsule).getByText("SVG · 折射 + RGB 色散").closest("article")!.querySelectorAll("feDisplacementMap");
  expect(channels[1].getAttribute("scale")).toBe(channels[3].getAttribute("scale"));
  fireEvent.click(screen.getByRole("button", { name: "自动移动背景" }));
  expect(capsule.querySelectorAll(".is-moving").length).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "重置参数" }));
  expect((screen.getByRole("slider", { name: "色差" }) as HTMLInputElement).value).toBe("1");
  expect(capsule.querySelector(".is-moving")).toBeNull();
});
