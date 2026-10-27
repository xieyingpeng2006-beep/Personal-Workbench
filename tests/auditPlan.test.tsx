import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { TaskPlan } from "../src/lib/taskplan";

const captured = vi.hoisted(() => ({ props: null as null | { plan: TaskPlan; togglePlanTask: (line: number) => Promise<void> } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../src/hooks/useAppState", () => ({ useAppState: () => ({
  state: { schedule: [], todo: [], txn: [], accounts: [], settings: { budget: 0, taskFile: "synthetic-plan.md" } },
  showToast: vi.fn(),
}) }));
vi.mock("../src/hooks/useNavigation", () => ({ useNavigation: () => ({ view: "plan", agentOpen: false }) }));
vi.mock("../src/hooks/useApps", () => ({ useApps: () => ({}) }));
vi.mock("../src/hooks/useAppDialogs", () => ({ useAppDialogs: () => ({}) }));
vi.mock("../src/hooks/useReminders", () => ({ useReminders: () => {} }));
vi.mock("../src/hooks/useSystemControls", () => ({ useSystemControls: () => {} }));
vi.mock("../src/hooks/usePlayerValue", () => ({ usePlayerValue: () => false }));
vi.mock("../src/lib/player", () => ({ player: {} }));
vi.mock("../src/components/Backgrounds", () => ({ BackgroundSurface: () => null }));
vi.mock("../src/components/navigation/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("../src/components/AppDialogs", () => ({ AppDialogs: () => null }));
vi.mock("../src/components/MusicPlayer", () => ({ MusicPlayer: () => null }));
vi.mock("../src/components/views/TodayView", () => ({ TodayView: () => null }));
vi.mock("../src/components/views/TodoView", () => ({ TodoView: () => null }));
vi.mock("../src/components/views/FinanceView", () => ({ FinanceView: () => null }));
vi.mock("../src/components/views/ScheduleView", () => ({ ScheduleView: () => null }));
vi.mock("../src/components/views/ReviewView", () => ({ ReviewView: () => null }));
vi.mock("../src/components/views/AgentView", () => ({ AgentView: () => null }));
vi.mock("../src/components/views/SettingsView", () => ({ SettingsView: () => null }));
vi.mock("../src/components/views/PlanView", () => ({ PlanView: (props: typeof captured.props) => { captured.props = props; return null; } }));
afterEach(cleanup);

it("A02: two task toggles issued before disk completion should both survive", async () => {
  localStorage.clear();
  let disk = "- [ ] first\n- [ ] second";
  const writes: Array<() => void> = [];
  vi.mocked(invoke).mockImplementation((name, args) => {
    if (name === "read_file") return Promise.resolve(disk);
    if (name === "write_file") return new Promise<void>(resolve => {
      writes.push(() => { disk = (args as { content: string }).content; resolve(); });
    });
    return Promise.resolve(false);
  });
  const { default: App } = await import("../src/App");
  await act(async () => { render(<App />); });
  expect(captured.props?.plan.tasks).toHaveLength(2);
  let first!: Promise<void>, second!: Promise<void>;
  await act(async () => {
    first = captured.props!.togglePlanTask(0);
    second = captured.props!.togglePlanTask(1);
  });
  await act(async () => { writes[0](); await first; });
  await act(async () => { writes[1](); await second; });
  expect(disk).toBe("- [x] first\n- [x] second");
});
