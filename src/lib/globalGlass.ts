import { createLensMap } from "./liquidGlass";
import type { GlassGeometry } from "../components/ui/LiquidGlassFilter";

const sidebarSurface = ".sidebar-shell>.island-surface";
const wallpaperSurfaces = `${sidebarSurface},.chrome-surface`;
const selector = `${wallpaperSurfaces},.mp-mask>.mp-bar,.player-dock`;
const lightFrostedPlayerSurfaces = ".mp-mask:not(.mp-pure)>.mp-bar,.player-dock";
const excluded = "[data-liquid-glass-off]";
const backgrounds = ".custom-background";
const dynamicBackground = '[data-kind="video"],[data-kind="gif"]';
type Target = { visible: boolean; key: string | null };

/** One observer pair for the whole app, including portals. Navigation, playback and compact chrome opt in. React continues to own all children.
 * Equal geometries share full-DPR maps; offscreen/unmounted surfaces release their filters.
 * No scroll/timeupdate polling, per-surface observers, screenshotting or animation loop.
 */
export function installGlobalGlass(publish: (geometries: GlassGeometry[]) => void, prefix: string) {
  const targets = new Map<HTMLElement, Target>();
  const pending = new Set<HTMLElement>();
  const pool = new Map<string, GlassGeometry>();
  // Reopening an island may reuse its PNG, while inactive SVG filters are still
  // released immediately. Bound both entry count and retained data-URL bytes.
  const maps = new Map<string, string>();
  const retainMap = (key: string, map: string) => {
    maps.delete(key); maps.set(key, map);
    let bytes = [...maps.values()].reduce((total, value) => total + value.length * 2, 0);
    while (maps.size > 12 || bytes > 4 * 1024 * 1024) {
      const first = maps.keys().next().value!;
      bytes -= maps.get(first)!.length * 2; maps.delete(first);
    }
  };
  let frame = 0, disposed = false, serial = 0, dirty = false, warned = false;
  const clear = (el: HTMLElement) => {
    el.removeAttribute("data-liquid-glass");
    el.style.removeProperty("--liquid-filter");
  };
  const schedule = () => { if (!disposed && !frame) frame = requestAnimationFrame(flush); };
  const enqueue = (el: HTMLElement) => { if (!disposed) { pending.add(el); schedule(); } };
  const resize = new ResizeObserver(entries => entries.forEach(entry => enqueue(entry.target as HTMLElement)));
  const intersection = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      const el = entry.target as HTMLElement, target = targets.get(el);
      if (target) { target.visible = entry.isIntersecting; enqueue(el); }
    });
  });
  const remove = (el: HTMLElement) => {
    clear(el); targets.delete(el); pending.delete(el); resize.unobserve(el); intersection.unobserve(el);
  };
  const discover = (node: Node) => {
    if (disposed || !(node instanceof Element)) return;
    const add = (el: Element) => {
      if (!(el instanceof HTMLElement) || targets.has(el) || el.closest(excluded)) return;
      targets.set(el, { visible: false, key: null }); resize.observe(el); intersection.observe(el);
    };
    if (node.matches(selector)) add(node);
    node.querySelectorAll(selector).forEach(add);
  };
  function flush() {
    frame = 0;
    if (disposed) return;
    for (const el of targets.keys()) if (!el.isConnected || !el.matches(selector) || el.closest(excluded)) remove(el);
    const reduced = document.body.classList.contains("reduce-transparency");
    const light = document.documentElement.dataset.theme === "light";
    // Match each surface to its own background. Pausing a video keeps its material stable.
    const appBackground = document.querySelector(".custom-background-app");
    const activePlayer = document.querySelector(".mp-mask:not(.hidden)");
    const backgroundFor = (el: HTMLElement) => {
      const player = el.closest(".mp-mask") ?? (el.classList.contains("window-controls") ? activePlayer : null);
      return player ? player.querySelector(".custom-background-player") : appBackground;
    };
    // Read all geometry before changing styles. Keep expensive map generation spread across frames.
    const work = [...pending].map(el => {
      const target = targets.get(el);
      if (!target) return null;
      const needsWallpaper = el.matches(wallpaperSurfaces) || (light && el.matches(lightFrostedPlayerSurfaces));
      if (!target.visible || reduced || (needsWallpaper && !backgroundFor(el))) return { el, target, width: 0, height: 0, radius: 0 };
      // Layout dimensions ignore parent transforms and preserve the existing measured capsule geometry.
      const width = el.offsetWidth, height = el.offsetHeight;
      const css = getComputedStyle(el), corner = css.borderTopLeftRadius || css.borderRadius;
      const radius = Math.min(width, height) * (corner.endsWith("%") ? parseFloat(corner) / 100 : 0);
      return { el, target, width, height, radius: corner.endsWith("%") ? radius : parseFloat(corner) || 0 };
    });
    let created = 0;
    for (const item of work) {
      if (!item) continue;
      const { el, target, width, height, radius } = item;
      if (width <= 0 || height <= 0) { target.key = null; clear(el); pending.delete(el); continue; }
      const dpr = window.devicePixelRatio || 1, r = Math.min(radius, width / 2, height / 2);
      const geometryKey = `${width}:${height}:${r}:${dpr}`;
      const singleRefraction = !!backgroundFor(el)?.matches(dynamicBackground);
      const key = `${geometryKey}:${singleRefraction ? "single" : "rgb"}`;
      if (!pool.has(key)) {
        if (created >= 3) continue;
        try {
          let map = maps.get(geometryKey);
          if (!map) { map = createLensMap(width, height, r, dpr); created++; }
          retainMap(geometryKey, map);
          pool.set(key, { id: `${prefix}-${++serial}`, width, height, map, singleRefraction });
          dirty = true;
        } catch (error) {
          target.key = null; el.dataset.liquidGlass = "fallback"; pending.delete(el);
          if (!warned) { console.warn("液态玻璃位移图不可用，保留背景模糊与可读性", error); warned = true; }
          continue;
        }
      }
      target.key = key;
      const value = `url("#${pool.get(key)!.id}")`;
      if (el.style.getPropertyValue("--liquid-filter") !== value) el.style.setProperty("--liquid-filter", value);
      if (el.dataset.liquidGlass !== "ready") el.dataset.liquidGlass = "ready";
      pending.delete(el);
    }
    const used = new Set([...targets.values()].map(target => target.key));
    for (const key of pool.keys()) if (!used.has(key)) { pool.delete(key); dirty = true; }
    if (dirty) { dirty = false; publish([...pool.values()]); }
    if (pending.size) schedule();
  }
  const refresh = () => { targets.forEach((_target, el) => pending.add(el)); schedule(); };
  const mutations = new MutationObserver(records => {
    if (disposed) return;
    for (const record of records) {
      if (record.type === "childList") {
        record.addedNodes.forEach(discover);
        if ([...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element && (node.matches(backgrounds) || node.querySelector(backgrounds)))) refresh();
        // A music time label replaces text nodes frequently; that does not change material geometry.
        if ([...record.removedNodes].some(node => node instanceof Element && (node.matches(selector) || node.querySelector(selector)))) schedule();
      } else if (record.target === document.body || record.target === document.documentElement || record.target instanceof Element && record.target.matches(`${backgrounds},.mp-mask`)) refresh();
      else if (record.target instanceof HTMLElement) {
        // React/HMR can opt an existing element into chrome without replacing its node.
        if (record.target.matches(selector)) discover(record.target);
        if (targets.has(record.target)) enqueue(record.target);
      }
    }
  });
  discover(document.body);
  mutations.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden", "data-kind"] });
  mutations.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.addEventListener("resize", refresh);
  return () => {
    disposed = true; cancelAnimationFrame(frame); mutations.disconnect(); resize.disconnect(); intersection.disconnect();
    window.removeEventListener("resize", refresh);
    targets.forEach((_target, el) => clear(el)); targets.clear(); pending.clear(); pool.clear(); maps.clear();
  };
}
