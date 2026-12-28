import { useCalendarConnection } from "../lib/calendarConnection";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { useLocale } from "../lib/locale";
import {
  CAPABILITY_STATUS_LABELS,
  deriveAgentCapabilities,
  type CapabilityActionTarget,
  type CapabilityRuntimeInput,
  type CapabilityStatus,
} from "../lib/agentCapabilities";
import { providerName } from "../lib/agentProviders";
import { Icon } from "../lib/icons";
import { loadWeatherPref } from "../lib/calendarWeather";

const STATUS_TAG_CLASS: Record<CapabilityStatus, string> = {
  ready: "tag-income",
  local_only: "tag-soft",
  need_auth: "tag-overdue",
  need_setup: "tag-soft",
  need_install: "tag-overdue",
  unchecked: "tag-soft",
  unavailable: "tag-expense",
};

export function AgentCapabilitiesPanel({
  runtime,
  onFillDraft,
  onNavigate,
  onClose,
}: {
  runtime: Omit<CapabilityRuntimeInput, "isOnline">;
  onFillDraft: (example: string) => void;
  onNavigate: (target: CapabilityActionTarget) => void;
  onClose: () => void;
}) {
  const { t: ui } = useLocale();
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false,
  );
  const systemCalendar = useCalendarConnection();
  const [groupFilter, setGroupFilter] = useState("全部");
  const [probes, setProbes] = useState<
    Pick<CapabilityRuntimeInput, "microphonePermission" | "offlineTranscription" | "weatherEnabled">
  >(() => {
    let weatherEnabled = true;
    try { weatherEnabled = loadWeatherPref().enabled; } catch { /* keep the visible default */ }
    return { microphonePermission: "unknown", offlineTranscription: "unknown", weatherEnabled };
  });

  useEffect(() => {
    const syncOnline = () => setIsOnline(navigator.onLine !== false);
    const syncWeather = () => {
      try { setProbes((p) => ({ ...p, weatherEnabled: loadWeatherPref().enabled })); } catch { /* ignore */ }
    };
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    window.addEventListener("wb-calendar-weather-changed", syncWeather);
    window.addEventListener("storage", syncWeather);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
      window.removeEventListener("wb-calendar-weather-changed", syncWeather);
      window.removeEventListener("storage", syncWeather);
    };
  }, []);

  /* 只读探测：不调用 getUserMedia、不查询在线服务、不下载模型，也不弹系统权限框。 */
  useEffect(() => {
    let active = true;
    let status: PermissionStatus | undefined;
    let onStatusChange: (() => void) | undefined;
    const permissions = typeof navigator !== "undefined" ? navigator.permissions : undefined;
    const mediaAvailable = typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
    if (!mediaAvailable) {
      setProbes((p) => ({ ...p, microphonePermission: "unavailable" }));
    } else if (permissions?.query) {
      void permissions.query({ name: "microphone" as PermissionName }).then((result) => {
        if (!active) return;
        status = result;
        const sync = () => {
          if (!active) return;
          const state = result.state === "granted" || result.state === "denied" ? result.state : "prompt";
          setProbes((p) => ({ ...p, microphonePermission: state }));
        };
        onStatusChange = sync;
        sync();
        if (typeof result.addEventListener === "function") result.addEventListener("change", sync);
        else result.onchange = sync;
      }).catch(() => { /* browser does not expose microphone permission state */ });
    }
    void invoke<{ available?: boolean }>("offline_transcribe_status").then((result) => {
      if (active) setProbes((p) => ({ ...p, offlineTranscription: result?.available ? "available" : "missing" }));
    }).catch(() => { /* leave the honest unchecked state */ });
    return () => {
      active = false;
      if (status && onStatusChange) {
        if (typeof status.removeEventListener === "function") status.removeEventListener("change", onStatusChange);
        else if (status.onchange === onStatusChange) status.onchange = null;
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const items = useMemo(
    () => deriveAgentCapabilities({ ...runtime, ...probes, isOnline, systemCalendar: runtime.systemCalendar ?? systemCalendar }),
    [runtime, probes, isOnline, systemCalendar],
  );

  const groups = useMemo(
    () => ["全部", ...Array.from(new Set(items.map((i) => i.group)))],
    [items],
  );

  const visible = useMemo(
    () => (groupFilter === "全部" ? items : items.filter((i) => i.group === groupFilter)),
    [items, groupFilter],
  );

  const counts = useMemo(() => {
    const map: Record<CapabilityStatus, number> = {
      ready: 0,
      local_only: 0,
      need_auth: 0,
      need_setup: 0,
      need_install: 0,
      unchecked: 0,
      unavailable: 0,
    };
    for (const item of items) map[item.status]++;
    return map;
  }, [items]);

  return createPortal(
    <div className="modal-mask show" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal agent-cap-dialog" role="dialog" aria-modal="true" aria-label={ui("助手能力说明", "Assistant capabilities")}>
        <header className="csv-dialog-head">
          <div>
            <h3>{ui("助手能力说明", "Assistant Capabilities")}</h3>
            <small className="muted">
              {ui(
                `实时状态 · 模式 ${runtime.mode.toUpperCase()} · ${runtime.localOnly ? `本机（${runtime.localModelName || "规则"}）` : `${providerName(runtime.provider)} / ${runtime.selectedModel?.name || runtime.options.model}`} · ${isOnline ? "在线" : "离线"}`,
                `Live status · ${runtime.mode.toUpperCase()} · ${isOnline ? "Online" : "Offline"}`,
              )}
            </small>
          </div>
          <button type="button" className="icon-btn" aria-label={ui("关闭能力说明", "Close capabilities")} onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </header>

        <div className="agent-cap-summary" role="status">
          {(["ready", "local_only", "need_auth", "need_setup", "need_install", "unchecked", "unavailable"] as const).map((status) => (
            <span key={status} className={"tag " + STATUS_TAG_CLASS[status]}>
              {CAPABILITY_STATUS_LABELS[status]} {counts[status]}
            </span>
          ))}
        </div>

        <div className="agent-profile-tabs" role="group" aria-label={ui("按模块筛选能力", "Filter capabilities by group")}>
          {groups.map((g) => (
            <button key={g} type="button" aria-pressed={groupFilter === g} onClick={() => setGroupFilter(g)}>
              {g}
            </button>
          ))}
        </div>

        <div className="agent-cap-body">
          <p className="agent-profile-note" style={{ marginTop: 0 }}>
            {ui(
              "以下状态实时派生自当前工具目录、模型配置、数据权限、工作区与网络状态；打开本页不会请求系统权限或发起扣费请求。点击示例仅填入输入框草稿，写操作发送后仍需确认。",
              "Derived live from active tools, model, permissions, workspace, and network. Clicking an example only fills the draft without sending.",
            )}
          </p>
          <div className="agent-cap-list">
            {visible.map((item) => (
              <article className="agent-cap-card" key={item.id} data-status={item.status}>
                <div className="agent-cap-card-head">
                  <div>
                    <strong>{item.title}</strong>
                    <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>{item.group}</span>
                  </div>
                  <span className={"tag " + STATUS_TAG_CLASS[item.status]}>{item.statusLabel}</span>
                </div>
                <p className="agent-cap-desc">{item.summary}</p>
                <p className="agent-cap-detail muted">{item.detail}</p>
                <div className="agent-cap-footer">
                  <div className="agent-cap-examples">
                    {item.examples.map((example) => (
                      <button
                        key={example}
                        type="button"
                        className="btn btn-sm btn-soft"
                        title={ui("点击仅填入草稿，不自动发送", "Fill draft only")}
                        onClick={() => {
                          onFillDraft(example);
                          onClose();
                        }}
                      >
                        「{example}」
                      </button>
                    ))}
                  </div>
                  {item.actionLabel && item.actionTarget && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        onNavigate(item.actionTarget!);
                        onClose();
                      }}
                    >
                      {item.actionLabel} →
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>

        <footer className="csv-dialog-footer">
          <button type="button" className="btn" onClick={onClose}>{ui("关闭", "Close")}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
