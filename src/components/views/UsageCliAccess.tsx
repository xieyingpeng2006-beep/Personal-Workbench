import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { quotaError } from "../../lib/usageCenter";

type CliProvider = "codex" | "grok";
type CliStatus = { installed: boolean; authFile: boolean; canLaunch: boolean };
const cliDetails = {
  codex: { name: "Codex", guide: "https://developers.openai.com/codex/cli" },
  grok: { name: "Grok", guide: "https://docs.x.ai/build/overview" },
};

function CliAccess({ provider, onRefresh }: { provider: CliProvider; onRefresh: () => void }) {
  const { name, guide } = cliDetails[provider];
  const [status, setStatus] = useState<CliStatus>();
  const [checking, setChecking] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [message, setMessage] = useState("");
  const detect = useCallback(async () => {
    setChecking(true);
    try { setStatus(await invoke<CliStatus>("quota_cli_status", { provider })); }
    catch (error) { setMessage(quotaError(error)); }
    finally { setChecking(false); }
  }, [provider]);

  useEffect(() => { void detect(); }, [detect]);
  const launch = async () => {
    setLaunching(true);
    setMessage("");
    try {
      await invoke("quota_cli_login", { provider });
      setMessage("登录终端已打开。完成浏览器授权后，点「读取额度」确认连接。");
    } catch (error) { setMessage(quotaError(error)); }
    finally { setLaunching(false); }
  };

  return <article className="uc-inset uc-cli-card" aria-label={`${name} CLI 接入`}>
    <div className="uc-row"><h3>{name} CLI</h3><span className="uc-badge">
      {status ? (status.installed ? "已检测到 CLI" : "未检测到 CLI") : checking ? "检测中…" : "检测失败"}
    </span></div>
    <p className="uc-muted">{status?.authFile ? "发现本机登录文件。读取额度以验证会话。" : "使用官方 CLI 登录，完成后可读取套餐额度。"}</p>
    <div className="uc-cli-command"><code>{provider} login</code>
      <button className="btn btn-ghost btn-sm" onClick={async () => {
        try { await navigator.clipboard.writeText(`${provider} login`); setMessage("登录命令已复制。"); }
        catch { setMessage("请手动复制上方登录命令。"); }
      }}>复制命令</button>
    </div>
    <div className="uc-actions">
      {status?.installed && status.canLaunch ?
        <button className="btn btn-primary btn-sm" disabled={launching} onClick={() => void launch()}>打开登录终端</button> :
        <button className="btn btn-soft btn-sm" onClick={() => void openUrl(guide).catch(error => setMessage(quotaError(error)))}>安装指南</button>}
      <button className="btn btn-soft btn-sm" disabled={checking} onClick={() => { setMessage(""); void detect(); }}>重新检测</button>
      <button className="btn btn-soft btn-sm" onClick={onRefresh}>读取额度</button>
    </div>
    <p role="status" className="uc-muted uc-form-status">{message}</p>
  </article>;
}

export function UsageCliAccess({ onRefresh }: { onRefresh: (provider: CliProvider) => void }) {
  return <section className="uc-panel">
    <div className="uc-section-head"><h2>CLI 接入</h2><p>由官方 CLI 管理登录。工作台读取套餐额度，凭据由 CLI 保管。</p></div>
    <div className="uc-cli-grid">
      {(["codex", "grok"] as const).map(provider => <CliAccess key={provider} provider={provider} onRefresh={() => onRefresh(provider)} />)}
    </div>
  </section>;
}
