import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { quotaError } from "../../lib/usageCenter";
import { providerName, type CliCredentialProvider } from "../../lib/agentProviders";

type CliProvider = "codex" | "grok";
type CliStatus = { installed: boolean; authFile: boolean; canLaunch: boolean };
const cliGuides = {
  codex: "https://developers.openai.com/codex/cli",
  grok: "https://docs.x.ai/build/overview",
  "grok-cursor": "https://cursor.com/docs/cli/installation",
};

function CliAccess({ provider, onRefresh }: { provider: CliCredentialProvider; onRefresh?: () => void }) {
  const name = provider === "grok-cursor" ? "Cursor" : providerName(provider);
  const guide = cliGuides[provider];
  const command = provider === "grok-cursor" ? "agent login" : `${provider} login`;
  const [status, setStatus] = useState<CliStatus>();
  const [checking, setChecking] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [message, setMessage] = useState("");
  const detect = useCallback(async () => {
    setChecking(true);
    try {
      setStatus(await invoke<CliStatus>("quota_cli_status", { provider }));
      window.dispatchEvent(new Event("wb-api-keys-changed"));
    }
    catch (error) { setMessage(quotaError(error)); }
    finally { setChecking(false); }
  }, [provider]);

  useEffect(() => { void detect(); }, [detect]);
  const launch = async () => {
    setLaunching(true);
    setMessage("");
    try {
      const installed = await invoke<boolean>("quota_cli_login", { provider });
      setMessage(installed ? provider === "grok-cursor" ? "登录终端已打开。完成授权后，在 Chat / Work 选择 Grok。" : "登录终端已打开。完成授权后，可读取额度或在 Chat / Work 选择对应模型。" :
        "终端已打开。请先按安装指南完成安装，再在终端中运行登录命令。");
    } catch (error) { setMessage(quotaError(error)); }
    finally { setLaunching(false); }
  };

  return <article className="uc-inset uc-cli-card" aria-label={`${name} CLI 接入`}>
    <div className="uc-row"><h3>{name} CLI</h3><span className="uc-badge">
      {status ? (status.installed ? "已检测到 CLI" : "未检测到 CLI") : checking ? "检测中…" : "检测失败"}
    </span></div>
    <p className="uc-muted">{provider === "grok-cursor" ? "登录 Cursor 账号后，可在 Chat / Work 的 Grok 供应商使用 Grok 4.7。" : status?.authFile ? "发现本机登录会话。可在 Chat / Work 选择模型，或读取套餐额度。" : `使用 ${name} 官方 CLI 完成账号登录，再在 Chat / Work 选择模型。`}</p>
    <div className="uc-cli-command"><code>{command}</code>
      <button className="btn btn-ghost btn-sm" onClick={async () => {
        try { await navigator.clipboard.writeText(command); setMessage("登录命令已复制。"); }
        catch { setMessage("请手动复制上方登录命令。"); }
      }}>复制命令</button>
    </div>
    <div className="uc-actions">
      {status?.canLaunch &&
        <button className="btn btn-primary btn-sm" disabled={launching} onClick={() => void launch()}>打开登录终端</button>}
      {(!status?.installed || !status.canLaunch) &&
        <button className="btn btn-soft btn-sm" onClick={() => void openUrl(guide).catch(error => setMessage(quotaError(error)))}>安装指南</button>}
      <button className="btn btn-soft btn-sm" disabled={checking} onClick={() => { setMessage(""); void detect(); }}>重新检测</button>
      {onRefresh && <button className="btn btn-soft btn-sm" onClick={onRefresh}>读取额度</button>}
    </div>
    <p role="status" className="uc-muted uc-form-status">{message}</p>
  </article>;
}

export function UsageCliAccess({ onRefresh }: { onRefresh: (provider: CliProvider) => void }) {
  return <section className="uc-panel">
    <div className="uc-section-head"><h2>CLI 接入</h2><p>登录后可读取套餐额度，也可在 Chat / Work 选择对应模型。</p></div>
    <div className="uc-cli-grid">
      <CliAccess provider="codex" onRefresh={() => onRefresh("codex")} />
      <CliAccess provider="grok-cursor" />
      <CliAccess provider="grok" onRefresh={() => onRefresh("grok")} />
    </div>
  </section>;
}
