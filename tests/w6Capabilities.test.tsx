import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deriveAgentCapabilities, type CapabilityRuntimeInput } from "../src/lib/agentCapabilities";
import { AgentCapabilitiesPanel } from "../src/components/AgentCapabilitiesPanel";
import { defaultAgentPermissions, updateCategoryPermission } from "../src/lib/agentPermissions";
import { FALLBACK_MODELS, providerModels } from "../src/lib/agentModels";
import { TOOL_DEFS } from "../src/lib/tools";
import { WORK_TOOLS } from "../src/lib/agentWork";
import { DESKTOP_TOOLS } from "../src/lib/agentDesktop";

function baseRuntime(overrides?: Partial<CapabilityRuntimeInput>): CapabilityRuntimeInput {
  return {
    mode: "work",
    localOnly: false,
    localModelReady: true,
    localModelName: "Qwen3.5-2B",
    hasRemoteKey: true,
    provider: "deepseek",
    options: { model: "deepseek-flash", effort: "low", preset: "default" },
    selectedModel: FALLBACK_MODELS[0],
    isOnline: true,
    permissions: defaultAgentPermissions(),
    profileMemoryEnabled: true,
    workspaceConnected: true,
    workspacePath: "D:\\Fixture",
    hasDesktop: true,
    availableTools: [...TOOL_DEFS, ...DESKTOP_TOOLS, ...WORK_TOOLS],
    ...overrides,
  };
}

describe("W6：助手能力页动态派生、草稿回填与零副作用验证", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("随服务商切换、断网、撤权、断开工作区立即更新状态", () => {
    const target = { provider: "deepseek", model: "deepseek-flash" };
    const granted = updateCategoryPermission(defaultAgentPermissions(), "schedule", { remote: true }, target);
    const base = baseRuntime({ permissions: granted });

    // 1. 初始状态：日程可用，工作区可用，联网可用
    const initial = deriveAgentCapabilities(base);
    expect(initial.find((c) => c.id === "schedule")?.status).toBe("ready");
    expect(initial.find((c) => c.id === "workspace_files")?.status).toBe("ready");
    expect(initial.find((c) => c.id === "web_search")?.status).toBe("ready");
    expect(initial.find((c) => c.id === "system_calendar")?.status).toBe("unchecked");
    expect(initial.find((c) => c.id === "weather")?.status).toBe("ready");
    expect(initial.find((c) => c.id === "journal_recording")?.status).toBe("unchecked");
    expect(initial.find((c) => c.id === "offline_transcription")?.status).toBe("unchecked");

    // 2. 切换服务商到 Kimi：日程远程绑定失效降为仅本机；Kimi 无内置联网但公开搜索仍可用
    const kimiModel = providerModels("kimi")[0];
    const switched = deriveAgentCapabilities({
      ...base,
      provider: "kimi",
      options: { provider: "kimi", model: kimiModel.id, effort: "low" },
      selectedModel: kimiModel,
    });
    expect(switched.find((c) => c.id === "schedule")?.status).toBe("local_only");
    expect(switched.find((c) => c.id === "schedule")?.detail).toContain("已切换模型");

    // 3. 断网：远程日程、工作区和联网搜索全部立刻转为不可用；天气也不可用，日历仍如实显示未检测
    const offline = deriveAgentCapabilities({ ...base, isOnline: false });
    expect(offline.find((c) => c.id === "schedule")?.status).toBe("unavailable");
    expect(offline.find((c) => c.id === "workspace_files")?.status).toBe("unavailable");
    expect(offline.find((c) => c.id === "web_search")?.status).toBe("unavailable");
    expect(offline.find((c) => c.id === "system_calendar")?.status).toBe("unchecked");
    expect(offline.find((c) => c.id === "weather")?.status).toBe("unavailable");

    // 3.5 系统日历、天气、录音与离线转写分别按真实条件派生，不再把在线等同于可用
    const probed = deriveAgentCapabilities({
      ...base,
      systemCalendar: "need_auth",
      weatherEnabled: false,
      microphonePermission: "granted",
      offlineTranscription: "missing",
    });
    expect(probed.find((c) => c.id === "system_calendar")?.status).toBe("need_auth");
    expect(probed.find((c) => c.id === "weather")?.status).toBe("need_setup");
    expect(probed.find((c) => c.id === "journal_recording")?.status).toBe("ready");
    expect(probed.find((c) => c.id === "offline_transcription")?.status).toBe("need_install");
    expect(probed.find((c) => c.id === "journal_recording")?.detail).toContain("本机");
    expect(probed.find((c) => c.id === "offline_transcription")?.detail).toContain("不会自动下载");

    // 4. 撤权：关闭日程本机权限后立刻转为需授权且清空示例
    const revoked = updateCategoryPermission(granted, "schedule", { local: false });
    const afterRevoke = deriveAgentCapabilities({ ...base, permissions: revoked });
    expect(afterRevoke.find((c) => c.id === "schedule")?.status).toBe("need_auth");
    expect(afterRevoke.find((c) => c.id === "schedule")?.examples).toEqual([]);

    // 5. 取消工作区连接：工作区文件立即转为需设置
    const noWs = deriveAgentCapabilities({ ...base, workspaceConnected: false, workspacePath: undefined });
    expect(noWs.find((c) => c.id === "workspace_files")?.status).toBe("need_setup");
  });

  it("UI 点击示例仅回填草稿且响应实时 offline 事件，绝不暗中请求权限或发起网络请求", () => {
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const onFillDraft = vi.fn();
    const onNavigate = vi.fn();
    const onClose = vi.fn();
    const { isOnline: _ignored, ...runtime } = baseRuntime();

    render(
      <AgentCapabilitiesPanel
        runtime={runtime}
        onFillDraft={onFillDraft}
        onNavigate={onNavigate}
        onClose={onClose}
      />,
    );

    // 打开能力页绝不请求麦克风或网络
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    // 触发断网事件，界面立即刷新出现离线不可用提示
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    act(() => { window.dispatchEvent(new Event("offline")); });
    expect(screen.getByText(/实时状态.*离线/)).toBeTruthy();
    expect(screen.getByText(/不可用\s*7/)).toBeTruthy();
    expect(screen.getByText(/未检测\s*3/)).toBeTruthy();

    // 恢复在线并点击示例：仅回填草稿并关闭面板，不直接发送；并支持直达 §7.2 日程与天气
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    act(() => { window.dispatchEvent(new Event("online")); });
    fireEvent.click(screen.getByRole("button", { name: "查看日程天气 →" }));
    expect(onNavigate).toHaveBeenCalledWith("schedule");
    fireEvent.click(screen.getAllByRole("button", { name: "前往日记 →" })[0]);
    expect(onNavigate).toHaveBeenCalledWith("journal");
    fireEvent.click(screen.getByRole("button", { name: "「每天 09:00 提醒我整理资料」" }));
    expect(onFillDraft).toHaveBeenCalledWith("每天 09:00 提醒我整理资料");
    expect(onClose).toHaveBeenCalled();
  });
});
