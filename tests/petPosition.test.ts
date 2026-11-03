import { beforeEach, expect, it, vi } from "vitest";
beforeEach(() => vi.resetModules());
it("starts at the reference right-hand position, ignoring positions from an earlier launch", async () => {
  localStorage.setItem("wb_pet_pos", JSON.stringify({ x: 8, y: 64 }));
  const { getPetPosition } = await import("../src/lib/petPosition");
  expect(getPetPosition(1440, 900)).toEqual({ x: 1112, y: 411 });
});
it("retains manual placement on remount and clamps small windows without losing the preferred position", async () => {
  const { getPetPosition, setPetPosition } = await import("../src/lib/petPosition");
  setPetPosition({ x: 1050, y: 620 });
  expect(getPetPosition(1440, 900)).toEqual({ x: 1050, y: 620 });
  expect(getPetPosition(960, 640)).toEqual({ x: 640, y: 440 });
  expect(getPetPosition(1440, 900)).toEqual({ x: 1050, y: 620 });
  setPetPosition(null);
  expect(getPetPosition(1440, 900)).toEqual({ x: 1112, y: 411 });
});
it("resets position when a new app runtime loads the module", async () => {
  const previous = await import("../src/lib/petPosition");
  previous.setPetPosition({ x: 100, y: 200 });
  vi.resetModules();
  const next = await import("../src/lib/petPosition");
  expect(next.getPetPosition(1440, 900)).toEqual({ x: 1112, y: 411 });
});
