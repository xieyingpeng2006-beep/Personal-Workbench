import { useEffect, useState } from "react";

export type TodaySkyPhase = "day" | "night";

/** 与 Android 版 FloatingDock.kt 的 isDaytimeHour 一致：06:00–17:59 太阳，18:00–05:59 月亮。 */
export function isDaytimeHour(hour: number): boolean {
  return hour >= 6 && hour < 18;
}

export function todaySkyPhase(hour: number): TodaySkyPhase {
  return isDaytimeHour(hour) ? "day" : "night";
}

interface CrescentMoonGeometry {
  outerCenterX: number; outerCenterY: number; outerRadius: number;
  innerCenterX: number; innerCenterY: number; innerRadius: number;
  outerStartDeg: number; outerSweepDeg: number;
  innerStartDeg: number; innerSweepDeg: number;
}

/** 移植 Android 版 computeCrescentMoonGeometry（24×24 视口），保留纤细且弯钩更深的月牙。 */
export function computeCrescentMoonGeometry(): CrescentMoonGeometry {
  const o1x = 11.0, o1y = 12.6, r1 = 8.6;
  const r2 = 7.6, offsetDist = 3.8;
  const theta = -36 * Math.PI / 180;
  const o2x = o1x + offsetDist * Math.cos(theta);
  const o2y = o1y + offsetDist * Math.sin(theta);
  const dx = o2x - o1x, dy = o2y - o1y;
  const d = Math.hypot(dx, dy);
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const ux = dx / d, uy = dy / d;
  const px = o1x + a * ux, py = o1y + a * uy;
  const pTopX = px + h * uy, pTopY = py - h * ux;
  const pBotX = px - h * uy, pBotY = py + h * ux;
  const deg = (cx: number, cy: number, x: number, y: number) => Math.atan2(y - cy, x - cx) * 180 / Math.PI;
  const outerStart = deg(o1x, o1y, pBotX, pBotY);
  const outerEnd = deg(o1x, o1y, pTopX, pTopY);
  const outerSweep = ((outerEnd - outerStart + 360) % 360 + 360) % 360;
  const innerStart = deg(o2x, o2y, pTopX, pTopY);
  const innerEnd = deg(o2x, o2y, pBotX, pBotY);
  const ccwDelta = ((innerStart - innerEnd + 360) % 360 + 360) % 360;
  return {
    outerCenterX: o1x, outerCenterY: o1y, outerRadius: r1,
    innerCenterX: o2x, innerCenterY: o2y, innerRadius: r2,
    outerStartDeg: outerStart, outerSweepDeg: outerSweep < 180 ? outerSweep + 360 : outerSweep,
    innerStartDeg: innerStart, innerSweepDeg: -(ccwDelta < 180 ? ccwDelta + 360 : ccwDelta),
  };
}

function arcPoint(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const angle = angleDeg * Math.PI / 180;
  return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
}

function formatPoint([x, y]: [number, number]): string {
  return `${x.toFixed(3)} ${y.toFixed(3)}`;
}

export function buildCrescentMoonPath(): string {
  const g = computeCrescentMoonGeometry();
  const outerSteps = Math.max(16, Math.ceil(Math.abs(g.outerSweepDeg) / 2));
  const innerSteps = Math.max(16, Math.ceil(Math.abs(g.innerSweepDeg) / 2));
  const points: string[] = [];
  for (let index = 0; index <= outerSteps; index++) {
    const angle = g.outerStartDeg + g.outerSweepDeg * index / outerSteps;
    points.push(formatPoint(arcPoint(g.outerCenterX, g.outerCenterY, g.outerRadius, angle)));
  }
  for (let index = 1; index <= innerSteps; index++) {
    const angle = g.innerStartDeg + g.innerSweepDeg * index / innerSteps;
    points.push(formatPoint(arcPoint(g.innerCenterX, g.innerCenterY, g.innerRadius, angle)));
  }
  return `M${points[0]}L${points.slice(1).join("L")}Z`;
}

/** 与 Android 版 buildFourPointStarPath 相同的凹腰四角星（默认坐标 17.3, 6.2, r=2.85, 凹腰 .30）。 */
export function buildFourPointStarPath(cx = 17.3, cy = 6.2, outerR = 2.85, waistControl = 0.30): string {
  const p = (x: number, y: number) => `${x.toFixed(3)} ${y.toFixed(3)}`;
  return `M${p(cx, cy - outerR)}Q${p(cx + waistControl, cy - waistControl)} ${p(cx + outerR, cy)}Q${p(cx + waistControl, cy + waistControl)} ${p(cx, cy + outerR)}Q${p(cx - waistControl, cy + waistControl)} ${p(cx - outerR, cy)}Q${p(cx - waistControl, cy - waistControl)} ${p(cx, cy - outerR)}Z`;
}

const SUN_STROKE_PATH = "M16 12C16 14.2091 14.2091 16 12 16C9.7909 16 8 14.2091 8 12C8 9.7909 9.7909 8 12 8C14.2091 8 16 9.7909 16 12ZM12 2C12 2.6667 12 3.3333 12 4M12 20C12 20.6667 12 21.3333 12 22M4.93 4.93C5.4 5.4 5.87 5.87 6.34 6.34M17.66 17.66C18.13 18.13 18.6 18.6 19.07 19.07M2 12C2.6667 12 3.3333 12 4 12M20 12C20.6667 12 21.3333 12 22 12M6.34 17.66C5.87 18.13 5.4 18.6 4.93 19.07M19.07 4.93C18.6 5.4 18.13 5.87 17.66 6.34";
const CRESCENT_PATH = buildCrescentMoonPath();
const STAR_PATH = buildFourPointStarPath();

function delayToNextMinute(): number {
  return 60_000 - (Date.now() % 60_000) + 30;
}

/** 与 Android 一样在分钟刻度更新小时，并在窗口重新聚焦/可见时补查，避免跨 06:00 / 18:00 后图标滞后。 */
function useLocalHour(): number {
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    let timer: number | undefined;
    const update = () => setHour(new Date().getHours());
    const schedule = () => {
      timer = window.setTimeout(() => {
        update();
        schedule();
      }, delayToNextMinute());
    };
    schedule();
    const onVisible = () => { if (document.visibilityState !== "hidden") update(); };
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return hour;
}

/** Windows 侧栏「今日」的太阳/月亮图标：白天橙色太阳，夜间亮黄弯月 + 四角星 + 小星点（对齐 Android 版）。 */
export function TodaySkyIcon({ size = 19, active = false }: { size?: number; active?: boolean }) {
  const phase = todaySkyPhase(useLocalHour());
  return <span className="today-sky-icon" data-phase={phase} data-active={active ? "true" : "false"}
    style={{ width: size, height: size }} aria-hidden="true">
    <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
      {phase === "day" ? <>
        <circle className="today-sky-sun-fill" cx="12" cy="12" r="4" />
        <path className="today-sky-sun-stroke" d={SUN_STROKE_PATH} />
      </> : <>
        <path className="today-sky-moon" d={CRESCENT_PATH} />
        <path className="today-sky-star" d={STAR_PATH} />
        <circle className="today-sky-dot" cx="20.6" cy="10.2" r="0.95" />
      </>}
    </svg>
  </span>;
}
