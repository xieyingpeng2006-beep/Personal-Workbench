import { useEffect, useRef, useState } from "react";
import * as db from "../lib/db";
import { knownModel, loadAgentOptions } from "../lib/agentModels";
import {
  canShareRemotely,
  categoryRemoteBinding,
  fetchProviderConfigId,
  isPermissionsPersistenceBlocked,
  isPersonalCategory,
  isRemoteBindingStale,
  PERMISSION_CATEGORIES,
  rebindRemotePermissions,
  revokeAllRemotePermissions,
  updateCategoryPermission,
  useAgentPermissions,
  type RemoteTarget,
} from "../lib/agentPermissions";
import { isAgentProvider, providerName } from "../lib/agentProviders";
import { useLocale } from "../lib/locale";
import { Icon } from "../lib/icons";
import type { AgentProfileTab } from "./AgentProfileSettings";

function readCurrentRemoteTarget(): (RemoteTarget & { modelName: string }) | undefined {
  const opts = loadAgentOptions();
  const provider = opts.provider ?? "deepseek";
  if (!opts.model) return undefined;
  const spec = knownModel(opts.model, provider);
  return { provider, model: opts.model, modelName: spec.name || opts.model };
}

export function AgentPermissionsSettings({
  showToast,
  onOpenAssistantDialog,
}: {
  showToast: (message: string) => void;
  onOpenAssistantDialog?: (tab: AgentProfileTab) => void;
}) {
  const { t: ui } = useLocale();
  const { permissions, setPermissions } = useAgentPermissions();
  const [target, setTarget] = useState<(RemoteTarget & { modelName: string }) | undefined>(() => readCurrentRemoteTarget());
  const [configId, setConfigId] = useState<string | undefined>(undefined);
  const [configLoading, setConfigLoading] = useState<boolean>(() => !!readCurrentRemoteTarget()?.provider);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const lock = useRef(false);
  const syncEpoch = useRef(0);

  useEffect(() => {
    let active = true;
    const sync = () => {
      const id = ++syncEpoch.current;
      const next = readCurrentRemoteTarget();
      setTarget(next);
      if (next?.provider) {
        setConfigLoading(true);
        void fetchProviderConfigId(next.provider)
          .then((cid) => { if (active && syncEpoch.current === id) setConfigId(cid); })
          .finally(() => { if (active && syncEpoch.current === id) setConfigLoading(false); });
      } else {
        setConfigId(undefined);
        setConfigLoading(false);
      }
    };
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener("wb-agent-options-changed", sync);
    window.addEventListener("wb-agent-model-catalog-changed", sync);
    window.addEventListener("wb-api-keys-changed", sync);
    window.addEventListener("focus", sync);
    return () => {
      active = false;
      window.removeEventListener("storage", sync);
      window.removeEventListener("wb-agent-options-changed", sync);
      window.removeEventListener("wb-agent-model-catalog-changed", sync);
      window.removeEventListener("wb-api-keys-changed", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);

  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (error) {
      showToast(ui("权限更新失败：", "Failed to update permissions: ") + String(error));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const remoteTarget: RemoteTarget | undefined = target
    ? { provider: target.provider, model: target.model, ...(configId ? { configId } : {}) }
    : undefined;
  const targetDisplay = target
    ? `${isAgentProvider(target.provider) ? providerName(target.provider) : target.provider} · ${target.modelName}`
    : ui("未选择远程模型", "No remote model selected");
  const staleBinding = isRemoteBindingStale(permissions, remoteTarget);
  const persistenceBlocked = isPermissionsPersistenceBlocked();

  return (
    <div className="card" id="agent-permissions-settings">
      <div className="card-h">
        <h2 tabIndex={-1}><Icon name="shield" size={20} />{ui("Agent 助手权限与隐私", "Assistant permissions & privacy")}</h2>
        {onOpenAssistantDialog && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => onOpenAssistantDialog("profile")}>
              {ui("形象与要求", "Profile")}
            </button>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => onOpenAssistantDialog("pet")}>
              {ui("桌宠模组", "Desktop pet")}
            </button>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => onOpenAssistantDialog("memory")}>
              {ui("记忆管理", "Memory")}
            </button>
          </div>
        )}
      </div>

      <p className="agent-profile-note" style={{ marginTop: 0 }}>
        {ui(
          "业务资料的本机读取与远程模型外发彻底分离。个人资料（日程、待办、财务、记忆、简报）默认仅在本机使用，不会随普通云端对话外发；开启远程共享时自动绑定当前供应商与模型，切换模型或撤权后下一轮立即生效。",
          "Local reading and remote sharing are strictly separated. Personal data stays local by default; remote sharing binds to the active provider and model and pauses automatically if you switch models.",
        )}
      </p>

      {persistenceBlocked && (
        <p role="alert" className="agent-perm-warn" style={{ marginTop: 0 }}>
          {ui("权限持久化尚未确认成功，已暂停所有个人资料远程共享。请重新点击「撤销全部远程共享」或重新保存。", "Permission persistence is unconfirmed. All personal remote sharing is paused until saved.")}
        </p>
      )}
      <div className="agent-perm-binding">
        <div>
          <strong>{ui("当前远程模型：", "Current remote model:")}</strong> {targetDisplay}
          {permissions.remoteBinding && (
            <div className="muted">
              {ui("已绑定授权：", "Authorized for:")}{" "}
              {isAgentProvider(permissions.remoteBinding.provider) ? providerName(permissions.remoteBinding.provider) : permissions.remoteBinding.provider}
              {" · "}
              {permissions.remoteBinding.model}
              {staleBinding ? ui("（与当前模型不一致，已自动暂停）", " (mismatch — paused)") : ""}
            </div>
          )}
        </div>
        <div className="agent-memory-actions">
          {staleBinding && remoteTarget && (
            <button
              type="button"
              className="btn btn-sm btn-soft"
              disabled={busy || configLoading}
              onClick={() => void run(async () => {
                await setPermissions(rebindRemotePermissions(permissions, remoteTarget));
                const msg = ui("已重新绑定当前模型授权，记忆需按需重新逐条确认", "Rebound remote authorization to current model.");
                setStatus(msg);
                showToast(msg);
              })}
            >
              {ui("授权当前模型", "Authorize current model")}
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={busy}
            onClick={() => void run(async () => {
              await setPermissions(revokeAllRemotePermissions(permissions));
              try {
                if ("revokeAllMemoryRemoteShares" in db && typeof db.revokeAllMemoryRemoteShares === "function") {
                  await db.revokeAllMemoryRemoteShares();
                }
              } catch { /* ignore */ }
              const msg = ui("已撤销全部个人资料与记忆远程共享，下一轮立即生效", "Revoked all personal and memory remote sharing.");
              setStatus(msg);
              showToast(msg);
            })}
          >
            {ui("撤销全部远程共享", "Revoke all remote sharing")}
          </button>
        </div>
      </div>

      <div className="agent-perm-list" role="list" aria-label={ui("数据访问权限清单", "Data access permissions")}>
        {PERMISSION_CATEGORIES.map((item) => {
          const entry = permissions.categories[item.id];
          const binding = item.personal ? categoryRemoteBinding(permissions, item.id) : undefined;
          const remoteEffective = canShareRemotely(permissions, item.id, remoteTarget);
          return (
            <div className="agent-perm-row" role="listitem" key={item.id}>
              <div className="agent-perm-info">
                <strong>{ui(item.label, item.labelEn)}</strong>
                <small>{ui(item.description, item.descriptionEn)}</small>
                {item.personal && entry.remote && !remoteEffective && (
                  <small className="agent-perm-warn">
                    {binding
                      ? ui(`已绑定到 ${isAgentProvider(binding.provider) ? providerName(binding.provider) : binding.provider} · ${binding.model}，与当前模型或配置不一致，当前不会外发`, `Bound to ${binding.provider} · ${binding.model} — paused for current target`)
                      : ui("已开启但绑定模型不一致，当前不会外发", "Enabled for another model — paused for current model")}
                  </small>
                )}
              </div>
              <div className="agent-perm-switches">
                <label>
                  <input
                    type="checkbox"
                    checked={entry.local}
                    disabled={busy}
                    aria-label={`${ui(item.label, item.labelEn)} ${ui("本机读取", "local read")}`}
                    onChange={(e) => void run(async () => {
                      const next = updateCategoryPermission(permissions, item.id, { local: e.target.checked }, remoteTarget);
                      await setPermissions(next);
                      if (item.id === "memory" && !e.target.checked) {
                        try {
                          if ("revokeAllMemoryRemoteShares" in db && typeof db.revokeAllMemoryRemoteShares === "function") {
                            await db.revokeAllMemoryRemoteShares();
                          }
                        } catch { /* ignore */ }
                      }
                      setStatus(ui("权限已更新，下一轮立即生效", "Permission updated."));
                    })}
                  />
                  {ui("本机读取", "Local")}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={entry.remote}
                    disabled={busy || !entry.local || (isPersonalCategory(item.id) && !entry.remote && (configLoading || !remoteTarget))}
                    aria-label={`${ui(item.label, item.labelEn)} ${ui("远程共享", "remote share")}`}
                    onChange={(e) => void run(async () => {
                      const next = updateCategoryPermission(permissions, item.id, { remote: e.target.checked }, remoteTarget);
                      await setPermissions(next);
                      if (item.id === "memory" && !e.target.checked) {
                        try {
                          if ("revokeAllMemoryRemoteShares" in db && typeof db.revokeAllMemoryRemoteShares === "function") {
                            await db.revokeAllMemoryRemoteShares();
                          }
                        } catch { /* ignore */ }
                      }
                      setStatus(
                        e.target.checked
                          ? ui(`已开启「${item.label}」远程共享并绑定当前模型`, `Enabled remote sharing for ${item.labelEn}.`)
                          : ui(`已关闭「${item.label}」远程共享，下一轮立即生效`, `Disabled remote sharing for ${item.labelEn}.`),
                      );
                    })}
                  />
                  {ui("远程共享", "Remote")}
                </label>
              </div>
            </div>
          );
        })}
      </div>
      {status && <p role="status" className="muted" style={{ margin: "10px 0 0", fontSize: 12 }}>{status}</p>}
    </div>
  );
}
