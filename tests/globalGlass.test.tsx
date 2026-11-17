import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StrictMode, useEffect } from "react";
import { createPortal } from "react-dom";
import { GlobalLiquidGlass } from "../src/components/ui/GlobalLiquidGlass";
import { LiquidGlassFilter } from "../src/components/ui/LiquidGlassFilter";
import { installGlobalGlass } from "../src/lib/globalGlass";
import type { GlassGeometry } from "../src/components/ui/LiquidGlassFilter";
import * as material from "../src/lib/liquidGlass";
import { readFileSync } from "node:fs";

class Resize {
  static all: Resize[] = [];
  observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn();
  constructor(readonly callback: ResizeObserverCallback) { Resize.all.push(this); }
}
class Intersection {
  static all: Intersection[] = [];
  observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn();
  constructor(readonly callback: IntersectionObserverCallback) { Intersection.all.push(this); }
  show(el: Element, visible = true) { this.callback([{ target: el, isIntersecting: visible }] as IntersectionObserverEntry[], this as unknown as IntersectionObserver); }
}
let frames: Map<number, FrameRequestCallback>, serial: number, published: GlassGeometry[], dispose: (() => void) | undefined;
const settle = async () => {
  await act(async () => { await Promise.resolve(); for (let i = 0; frames.size && i < 20; i++) { const work = [...frames.values()]; frames.clear(); work.forEach(callback => callback(1)); await Promise.resolve(); } });
};
function surface(label = "播放控制", width = 80, height = 34) {
  const el = document.createElement("div"); el.className = "player-dock"; el.textContent = label; el.style.borderRadius = "12px"; el.style.borderTopLeftRadius = "12px";
  Object.defineProperties(el, { offsetWidth: { value: width, configurable: true }, offsetHeight: { value: height, configurable: true } });
  document.body.append(el); return el;
}
beforeEach(() => {
  frames = new Map(); serial = 0; published = []; Resize.all = []; Intersection.all = [];
  vi.stubGlobal("ResizeObserver", Resize); vi.stubGlobal("IntersectionObserver", Intersection);
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => { frames.set(++serial, callback); return serial; }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => frames.delete(id)));
  vi.spyOn(material, "createLensMap").mockReturnValue("data:image/png;base64,map");
});
afterEach(() => {
  dispose?.(); dispose = undefined; cleanup(); document.body.replaceChildren(); document.body.className = "";
  document.documentElement.removeAttribute("data-theme"); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const install = () => { dispose = installGlobalGlass(value => { published = value; }, "test"); return Intersection.all.at(-1)!; };

it("discovers a chrome class added to an existing node and releases it when removed", async () => {
  const el=surface();el.className="window-controls";
  const bg=document.createElement("div");bg.className="custom-background custom-background-app";document.body.append(bg);
  const io=install();expect(io.observe).not.toHaveBeenCalledWith(el);
  el.classList.add("chrome-surface");await settle();expect(io.observe).toHaveBeenCalledWith(el);
  io.show(el);await settle();expect(el.dataset.liquidGlass).toBe("ready");
  el.classList.remove("chrome-surface");await settle();expect(el.dataset.liquidGlass).toBeUndefined();expect(published).toHaveLength(0);
});

it("enables sidebar and compact chrome refraction over wallpaper and restores theme surfaces on removal", async () => {
  const controls=surface(); controls.className="window-controls chrome-surface";
  const identity=surface(); identity.className="topbar-identity chrome-surface";
  const sidebar=document.createElement("aside"); sidebar.className="sidebar-shell";
  const rail=surface(); rail.className="island-surface"; sidebar.append(rail); document.body.append(sidebar);
  const io=install(); io.show(controls); io.show(identity); io.show(rail); await settle();
  expect(published).toHaveLength(0);
  expect(rail.dataset.liquidGlass).toBeUndefined();
  const app=document.createElement("div");app.className="custom-background custom-background-app";app.dataset.kind="image";document.body.append(app);await settle();
  expect(controls.dataset.liquidGlass).toBe("ready");expect(identity.dataset.liquidGlass).toBe("ready");
  expect(rail.dataset.liquidGlass).toBe("ready");
  expect(published[0].singleRefraction).toBe(false);
  app.dataset.kind="video";await settle();expect(published[0].singleRefraction).toBe(true);
  const player=document.createElement("div");player.className="mp-mask hidden";document.body.append(player);await settle();
  player.classList.remove("hidden");await settle();expect(controls.dataset.liquidGlass).toBeUndefined();expect(identity.dataset.liquidGlass).toBe("ready");
  player.classList.add("hidden");await settle();expect(controls.dataset.liquidGlass).toBe("ready");
  app.remove();await settle();expect(published).toHaveLength(0);expect(controls.style.getPropertyValue("--liquid-filter")).toBe("");
  expect(rail.dataset.liquidGlass).toBeUndefined();
});

it("selects moving-background refraction independently, reuses maps, and restores RGB after reset", async () => {
  const app = surface(), bar = surface(); bar.className = "mp-bar";
  const player = document.createElement("div"); player.className = "mp-mask"; player.append(bar); document.body.append(player);
  const appBackground = document.createElement("div"); appBackground.className = "custom-background custom-background-app"; appBackground.dataset.kind = "video";
  document.body.append(appBackground);
  const io = install(); io.show(app); io.show(bar); await settle();
  const mode = (el: HTMLElement) => published.find(g => el.style.getPropertyValue("--liquid-filter").includes(g.id))!.singleRefraction;
  expect(mode(app)).toBe(true); expect(mode(bar)).toBe(false); expect(published).toHaveLength(2);
  expect(material.createLensMap).toHaveBeenCalledTimes(1);
  const playerBackground = document.createElement("div"); playerBackground.className = "custom-background custom-background-player"; playerBackground.dataset.kind = "gif";
  player.append(playerBackground); await settle();
  expect(mode(bar)).toBe(true); expect(published).toHaveLength(1);
  const frameCount = vi.mocked(requestAnimationFrame).mock.calls.length;
  appBackground.dataset.motion = "paused"; await settle();
  expect(mode(app)).toBe(true); expect(requestAnimationFrame).toHaveBeenCalledTimes(frameCount);
  appBackground.dataset.kind = "image"; await settle();
  expect(mode(app)).toBe(false); expect(mode(bar)).toBe(true);
  playerBackground.remove(); await settle(); expect(mode(bar)).toBe(false); expect(published).toHaveLength(1);
  appBackground.remove(); await settle(); expect(mode(app)).toBe(false);
  expect(material.createLensMap).toHaveBeenCalledTimes(1);
  document.body.classList.add("reduce-transparency"); await settle(); expect(published).toHaveLength(0);
});

it("uses frosted controls on the default light background and preserves wallpaper and fullscreen refraction", async () => {
  document.documentElement.dataset.theme = "light";
  const dock = surface(), bar = surface(); bar.className = "mp-bar";
  const player = document.createElement("div"); player.className = "mp-mask"; player.append(bar); document.body.append(player);
  const io = install(); io.show(dock); io.show(bar); await settle();
  expect(published).toHaveLength(0);
  const wallpaper = document.createElement("div"); wallpaper.className = "custom-background custom-background-app"; document.body.append(wallpaper);
  await settle();
  expect(dock.dataset.liquidGlass).toBe("ready");
  expect(bar.dataset.liquidGlass).toBeUndefined();
  wallpaper.remove();
  player.classList.add("mp-pure"); await settle();
  expect(dock.dataset.liquidGlass).toBeUndefined();
  expect(bar.dataset.liquidGlass).toBe("ready");
});

it("retains lens texture, neutral correction and alpha while removing two color passes only in the dynamic mode", () => {
  const props = { id: "lens", width: 80, height: 34, map: "fixture.png" };
  const view = render(<svg><LiquidGlassFilter {...props} /></svg>);
  expect(view.container.querySelectorAll('feDisplacementMap[in="SourceGraphic"]')).toHaveLength(3);
  view.rerender(<svg><LiquidGlassFilter {...props} singleRefraction /></svg>);
  expect(view.container.querySelectorAll('feDisplacementMap[in="SourceGraphic"]')).toHaveLength(1);
  expect(view.container.querySelector('feDisplacementMap[in="SourceGraphic"]')?.getAttribute("scale")).toBe(String(material.glassScales(3, 1, 34).green));
  expect(view.container.querySelector("feColorMatrix")).toBeNull();
  expect(view.container.querySelector("feTurbulence")).not.toBeNull();
  expect(view.container.querySelector("feComponentTransfer")).not.toBeNull();
  expect(view.container.querySelector('feComposite[in2="SourceGraphic"][operator="in"]')).not.toBeNull();
  view.rerender(<svg><LiquidGlassFilter {...props} /></svg>);
  expect(view.container.querySelectorAll("feColorMatrix")).toHaveLength(3);
});

it("shares a full-DPR lens across equal surfaces and releases unmounted or offscreen geometry", async () => {
  const first = surface(), second = surface(); const io = install();
  io.show(first); io.show(second); await settle();
  expect(material.createLensMap).toHaveBeenCalledTimes(1); expect(published).toHaveLength(1);
  expect(first.style.getPropertyValue("--liquid-filter")).toBe(second.style.getPropertyValue("--liquid-filter"));
  first.remove(); await settle(); expect(published).toHaveLength(1);
  io.show(second, false); await settle(); expect(published).toHaveLength(0);
  expect(second.hasAttribute("data-liquid-glass")).toBe(false);
});

it("reuses a reopened surface without retaining its inactive SVG filter", async () => {
  const el = surface(); const io = install();
  io.show(el); await settle();
  io.show(el, false); await settle();
  expect(published).toHaveLength(0);
  io.show(el); await settle();
  expect(published).toHaveLength(1);
  expect(material.createLensMap).toHaveBeenCalledTimes(1);
  // A new DPR still needs its own map.
  vi.stubGlobal("devicePixelRatio", 2); window.dispatchEvent(new Event("resize")); await settle();
  expect(material.createLensMap).toHaveBeenCalledTimes(2);
});

it("evicts old lens maps after the bounded cache fills", async () => {
  const el = surface(); const io = install();
  io.show(el); await settle();
  for (let w = 81; w <= 93; w++) {
    Object.defineProperty(el, "offsetWidth", { value: w });
    window.dispatchEvent(new Event("resize")); await settle();
  }
  expect(material.createLensMap).toHaveBeenCalledTimes(14);
  Object.defineProperty(el, "offsetWidth", { value: 80 });
  window.dispatchEvent(new Event("resize")); await settle();
  expect(material.createLensMap).toHaveBeenCalledTimes(15);
});

it("discovers dynamic body portals and island/capsule surfaces while honoring explicitly opted-out surfaces", async () => {
  const io = install();
  const portal = document.createElement("section"); portal.className = "player-dock"; document.body.append(portal);
  const child = document.createElement("button"); child.textContent = "动态保存"; portal.append(child);
  const lab = document.createElement("div"); lab.setAttribute("data-liquid-glass-off", ""); const sample = surface("模糊对照"); lab.append(sample); document.body.append(lab);
  await settle();
  expect(io.observe).toHaveBeenCalledWith(portal); expect(io.observe).not.toHaveBeenCalledWith(child);
  expect(io.observe).not.toHaveBeenCalledWith(sample);
  Object.defineProperties(portal, { offsetWidth: { value: 760 }, offsetHeight: { value: 88 } });
  io.show(portal); await settle(); expect(portal.dataset.liquidGlass).toBe("ready"); expect(child.dataset.liquidGlass).toBeUndefined(); expect(sample.dataset.liquidGlass).toBeUndefined();
});

it("regenerates only on geometry/DPR changes and honors reduced transparency in both directions", async () => {
  const el = surface(); const io = install(); io.show(el); await settle();
  document.documentElement.dataset.theme = "dark"; await settle();
  expect(material.createLensMap).toHaveBeenCalledTimes(1);
  Object.defineProperty(el, "offsetWidth", { value: 120 });
  Resize.all[0].callback([{ target: el }] as ResizeObserverEntry[], Resize.all[0] as unknown as ResizeObserver); await settle();
  expect(published[0].width).toBe(120);
  vi.stubGlobal("devicePixelRatio", 2); window.dispatchEvent(new Event("resize")); await settle();
  expect(material.createLensMap).toHaveBeenLastCalledWith(120, 34, 12, 2);
  document.body.classList.add("reduce-transparency"); await settle(); expect(published).toHaveLength(0); expect(el.dataset.liquidGlass).toBeUndefined();
  document.body.classList.remove("reduce-transparency"); await settle(); expect(el.dataset.liquidGlass).toBe("ready");
});

it("keeps checked/disabled/click/focus semantics and the workbench/Audio lifetime under StrictMode", async () => {
  let mounted = 0;
  function Workbench() { useEffect(() => { mounted++; }, []); return <div className="player-dock"><button aria-pressed="true" onClick={click}>当前入口</button>{createPortal(<button disabled>保存中</button>, document.body)}</div>; }
  const click = vi.fn(), audio = vi.fn(); vi.stubGlobal("Audio", audio);
  const view = render(<><Workbench /><StrictMode><GlobalLiquidGlass /></StrictMode></>);
  const first = screen.getByRole("button", { name: "当前入口" });
  Object.defineProperties(first.parentElement!, { offsetWidth: { value: 80 }, offsetHeight: { value: 34 } });
  Intersection.all.at(-1)!.show(first.parentElement!); await settle();
  expect(first.dataset.liquidGlass).toBeUndefined();
  first.focus(); fireEvent.click(first); expect(click).toHaveBeenCalledOnce(); expect(document.activeElement).toBe(first);
  expect(first.getAttribute("aria-pressed")).toBe("true"); expect((screen.getByText("保存中") as HTMLButtonElement).disabled).toBe(true);
  expect(first.childNodes).toHaveLength(1); expect(mounted).toBe(1); expect(audio).not.toHaveBeenCalled();
  expect(document.querySelectorAll("feColorMatrix")).toHaveLength(3);
  view.unmount(); await settle();
  expect(Resize.all.every(observer => observer.disconnect.mock.calls.length === 1)).toBe(true);
  expect(Intersection.all.every(observer => observer.disconnect.mock.calls.length === 1)).toBe(true);
  expect(document.querySelector(".global-liquid-glass-defs")).toBeNull(); expect(frames.size).toBe(0);
});

it("bounds work per frame and cancels all pending work on dispose", async () => {
  const controls = Array.from({ length: 12 }, (_, i) => surface(String(i), 80 + i)); const io = install();
  controls.forEach(el => io.show(el));
  const initial = [...frames.values()]; frames.clear(); initial.forEach(callback => callback(1));
  expect(material.createLensMap).toHaveBeenCalledTimes(3); expect(frames.size).toBe(1);
  dispose!(); dispose = undefined; await settle();
  expect(material.createLensMap).toHaveBeenCalledTimes(3); expect(controls.every(el => !el.hasAttribute("data-liquid-glass"))).toBe(true);
});

it("ignores playback time text updates instead of scheduling material work on every tick", async () => {
  const el = surface(); const time = document.createElement("span"); time.textContent = "0:01"; document.body.append(time);
  const io = install(); io.show(el); await settle();
  const count = vi.mocked(material.createLensMap).mock.calls.length;
  time.textContent = "0:02"; await settle();
  expect(frames.size).toBe(0); expect(material.createLensMap).toHaveBeenCalledTimes(count);
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
});

it("retains an explicit blur fallback if map creation fails without throwing into application actions", async () => {
  vi.mocked(material.createLensMap).mockImplementation(() => { throw new Error("No canvas"); });
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const el = surface(); const io = install(); io.show(el); await settle();
  expect(el.dataset.liquidGlass).toBe("fallback"); expect(published).toHaveLength(0); expect(warning).toHaveBeenCalledOnce();
  const click = vi.fn(); el.addEventListener("click", click); el.click(); expect(click).toHaveBeenCalledOnce();
});

it("preserves original transparent material and checks text-edge contrast independently", () => {
  const css = readFileSync("src/styles/global-liquid-glass.css", "utf8");
  expect(css).not.toContain("button");
  expect(css).toContain(".sidebar-shell>.island-surface"); expect(css).toContain(".mp-mask>.mp-bar"); expect(css).toContain(".player-dock");
  const lum = (rgb: number[]) => rgb.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const rgba = (text: string) => text.match(/rgba\(([^)]+)\)/)![1].split(",").map(Number);
  const layers = [...css.matchAll(/background:linear-gradient\(rgba\(247,255,224,.07\),rgba\(247,255,224,.07\)\),([^;]+);/g)].map(match => rgba(match[1]));
  expect(layers).toHaveLength(2);
  expect(layers[0]).toEqual([16,37,55,.18]);
  expect(layers[1]).toEqual([255,255,255,.1]);
  // Foreground edge contrast is independent of the wallpaper/material opacity.
  const edge=[7,17,28].map(v=>v*.85+255*.15);
  expect((lum([224,233,242])+.05)/(lum(edge)+.05)).toBeGreaterThanOrEqual(4.5);
  for (const [fill, behind, ink] of [[layers[0], [107,107,107], [234,243,250]]] as const) {
    const background = fill.slice(0,3).map((v,i) => (v * fill[3] + behind[i] * (1-fill[3])) * .93 + [247,255,224][i] * .07);
    const a=lum(background), b=lum([...ink]);
    expect((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toBeGreaterThanOrEqual(4.5);
  }
});
