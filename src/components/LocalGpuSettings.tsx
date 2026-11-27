import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LOCAL_COMPUTE_KEY, readLocalCompute, type LocalCompute, type LocalGpuStatus } from "../lib/localAgent";
import { useLocale } from "../lib/locale";
import { isMacOS } from "../lib/platform";

export function LocalGpuSettings() {
  const { t } = useLocale();
  const mac = isMacOS();
  const [status, setStatus] = useState<LocalGpuStatus | null>();
  const [compute, setCompute] = useState(readLocalCompute);
  const [saveError, setSaveError] = useState(false);
  useEffect(() => {
    let active = true;
    void invoke<LocalGpuStatus>("local_gpu_status").then(value => { if (active) setStatus(value ?? null); })
      .catch(() => { if (active) setStatus(null); });
    return () => { active = false; };
  }, []);

  const device = compute === "cpu" || (compute === "auto" && status?.cpuFallback) ? "CPU" : status?.preferredGpu ?? "CPU";
  const loaded = status?.activeGpu ?? (status?.activeCpu ? "CPU" : undefined);
  return <div className="agent-local-gpu-settings">
    <label className="agent-local-context-setting">{t("推理设备", "Inference device")}
      <select className="input" value={compute} onChange={event => {
        const next = event.target.value as LocalCompute;
        try { localStorage.setItem(LOCAL_COMPUTE_KEY, next); setCompute(next); setSaveError(false); }
        catch { setSaveError(true); }
      }}>
        <option value="auto">{t("自动", "Auto")}</option>
        <option value="cpu">CPU</option>
        <option value="gpu" disabled={!status?.preferredGpu}>{mac ? "Metal GPU" : t("独显", "Discrete GPU")}</option>
      </select>
    </label>
    <div className="agent-local-gpu-detail" role="status">
      {status === undefined ? t("正在检测…", "Detecting hardware…")
        : status === null ? t("暂时无法读取设备状态。", "Hardware status is temporarily unavailable.")
          : compute === "gpu" && !status.preferredGpu ? t("当前没有可用的兼容 GPU，请选择自动或 CPU。", "No compatible GPU. Select Auto or CPU.")
            : <>{t("下次推理使用", "Next inference uses")} {device}
              {loaded && <small>{t("当前模型加载于", "Current model loaded on")} {loaded}{status.cpuFallback ? t("（GPU 不可用，已回退）", " (fallback after GPU became unavailable)") : ""}</small>}</>}
      {status?.detectionError && compute !== "cpu" && <small>{mac ? t("Metal 设备检测失败。", "Metal detection failed.") : t("Vulkan 设备检测失败，请检查显卡驱动。", "Vulkan detection failed. Check the graphics driver.")}</small>}
    </div>
    {saveError && <small role="alert">{t("推理设备设置保存失败。", "Could not save the inference device setting.")}</small>}
  </div>;
}
