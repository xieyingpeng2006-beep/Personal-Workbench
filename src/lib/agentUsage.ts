import { addDays } from "./types";
export interface UsageTotal { calls: number; token_in: number; token_out: number }
export interface UsageDay extends UsageTotal { day: string }
export interface UsageDashboard { week: UsageTotal; month: UsageTotal; total: UsageTotal; days: UsageDay[] }
export const emptyUsage = (): UsageTotal => ({ calls: 0, token_in: 0, token_out: 0 });
export function usageWindow(now = new Date()) {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const start = (day: string) => new Date(`${day}T00:00:00`).getTime();
  return { today, weekStart: start(addDays(today, -6)), monthStart: start(addDays(today, -29)), end: start(addDays(today, 1)) };
}
export function fillUsageDays(rows: UsageDay[], today: string): UsageDay[] {
  const byDay = new Map(rows.map(row => [row.day, row]));
  return Array.from({ length: 30 }, (_, i) => {
    const day = addDays(today, i - 29);
    return { ...emptyUsage(), ...byDay.get(day), day };
  });
}
