import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCrescentMoonPath,
  buildFourPointStarPath,
  isDaytimeHour,
  TodaySkyIcon,
  todaySkyPhase,
} from "../src/components/navigation/TodaySkyIcon";

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("TodaySkyIcon (Android-aligned Today icon)", () => {
  it("uses the Android 06:00–17:59 daytime / 18:00–05:59 nighttime boundaries", () => {
    expect([0, 5, 6, 17, 18, 23].map(isDaytimeHour)).toEqual([false, false, true, true, false, false]);
    expect([5, 6, 17, 18].map(todaySkyPhase)).toEqual(["night", "day", "day", "night"]);
  });

  it("renders the orange sun by day and the crescent moon + four-point star + dot at night", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 22, 10, 30, 0));
    const day = render(<TodaySkyIcon size={19} active />);
    const dayRoot = day.container.querySelector(".today-sky-icon") as HTMLElement;
    expect(dayRoot.dataset.phase).toBe("day");
    expect(dayRoot.dataset.active).toBe("true");
    expect(dayRoot.querySelector(".today-sky-sun-fill")).toBeTruthy();
    expect(dayRoot.querySelector(".today-sky-sun-stroke")).toBeTruthy();
    expect(dayRoot.querySelector(".today-sky-moon")).toBeNull();
    day.unmount();

    vi.setSystemTime(new Date(2026, 11, 22, 21, 15, 0));
    const night = render(<TodaySkyIcon size={19} />);
    const nightRoot = night.container.querySelector(".today-sky-icon") as HTMLElement;
    expect(nightRoot.dataset.phase).toBe("night");
    expect(nightRoot.dataset.active).toBe("false");
    expect(nightRoot.querySelector(".today-sky-moon")).toBeTruthy();
    expect(nightRoot.querySelector(".today-sky-star")).toBeTruthy();
    expect(nightRoot.querySelector(".today-sky-dot")).toBeTruthy();
    expect(nightRoot.querySelector(".today-sky-sun-stroke")).toBeNull();
  });

  it("switches automatically across 18:00 without remounting", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 22, 17, 59, 30));
    const view = render(<TodaySkyIcon size={19} active />);
    const root = view.container.querySelector(".today-sky-icon") as HTMLElement;
    expect(root.dataset.phase).toBe("day");
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    expect(root.dataset.phase).toBe("night");
    expect(root.dataset.active).toBe("true");
    expect(root.querySelector(".today-sky-moon")).toBeTruthy();
  });

  it("ports the Android crescent and concave star geometry inside the 24×24 viewport", () => {
    const moon = buildCrescentMoonPath();
    const star = buildFourPointStarPath();
    expect(moon.startsWith("M")).toBe(true);
    expect(moon.endsWith("Z")).toBe(true);
    expect(moon).not.toMatch(/NaN|Infinity/);
    expect(star).not.toMatch(/NaN|Infinity/);
    const nums = [...moon.matchAll(/-?\d+(?:\.\d+)?/g)].map(match => Number(match[0]));
    expect(Math.min(...nums)).toBeGreaterThan(0);
    expect(Math.max(...nums)).toBeLessThan(24);
    expect(moon).not.toEqual(star);
  });
});
