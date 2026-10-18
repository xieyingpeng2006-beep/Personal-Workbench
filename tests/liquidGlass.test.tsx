import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createLensMap, glassScales, lensVector } from "../src/lib/liquidGlass";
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

it("keeps the explicit blur fallback interactive without lens observers", () => {
  const view = render(<LiquidGlass variant="blur"><button>播放</button></LiquidGlass>);
  expect(Observer.all).toHaveLength(0);
  expect(view.container.querySelector("filter")).toBeNull();
  expect(view.container.querySelector(".liquid-glass-backdrop")?.getAttribute("style")).not.toContain("url(");
  expect(screen.getByRole("button", { name: "播放" }).disabled).toBe(false);
});

it("reports unavailable canvas and preserves content with a blur fallback", () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => { throw new Error("Canvas unavailable"); });
  const view = render(<LiquidGlass><button>下一首</button></LiquidGlass>);
  expect(screen.getByRole("alert").textContent).toContain("Canvas unavailable");
  expect(view.container.querySelector("filter")).toBeNull();
  expect(view.container.querySelector(".liquid-glass-backdrop")?.getAttribute("style")).toContain("blur(3px)");
  expect(screen.getByRole("button", { name: "下一首" }).disabled).toBe(false);
  view.unmount();
  expect(Observer.all.every(observer => observer.disconnect.mock.calls.length === 1)).toBe(true);
});

it("produces the original lens pixels at rounded edges and flat centres for fractional DPR", () => {
  let actual = new Uint8ClampedArray();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (image: ImageData) => { actual = image.data; },
  }) as unknown as CanvasRenderingContext2D);
  for (const [w, h, radius, dpr] of [[80, 160, 24, 1], [200, 120, 24, 1.25], [150, 60, 999, 2], [30, 20, 0, 1.5], [5, 7, 3, 1]]) {
    createLensMap(w, h, radius, dpr);
    const width = Math.ceil(w * dpr), height = Math.ceil(h * dpr);
    const expected = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const value = lensVector((x + .5) / dpr, (y + .5) / dpr, w, h, radius);
      expected.set([Math.round((.5 + value.x * .5) * 255), Math.round((.5 + value.y * .5) * 255), Math.round(value.rim * 255), 255], (y * width + x) * 4);
    }
    expect(actual).toEqual(expected);
  }
});
