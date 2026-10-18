import { Icon } from "../../../lib/icons";
import type { AccountStatus } from "../../../lib/music/types";
import type { NeteaseLoginState } from "../../../hooks/useNeteaseLogin";
import type { MusicAccountsProps } from "../MusicAccounts";

export function AccountPlatformList({ status, saved, onUnsupported }: { status: AccountStatus; saved?: boolean; onUnsupported: () => void }) {
  const text = status.status === "verified" ? "已登录" : saved ? "会话已保存" : status.configured ? "待验证" : "未登录";
  return <nav className="account-platforms" aria-label="音乐平台"><span className="account-eyebrow">音乐平台</span>
    <button className={`account-platform selected ${saved || status.status === "verified" ? "connected" : ""}`} aria-current="true"><span className="account-logo"><Icon name="netease" size={27} /></span><strong>网易云音乐</strong><span className="account-state">{text}</span><i /></button>
    {["QQ 音乐", "酷狗音乐", "更多平台"].map((name, index) => <button className="account-platform placeholder" key={name} onClick={onUnsupported}><span className="account-placeholder-icon">{["Q", "K", "+"][index]}</span><strong>{name}</strong><span className="account-state">暂未接入</span><i /></button>)}
    <p className="account-platform-note">选择官方登录或手动导入<br />随时管理你的账号连接</p>
  </nav>;
}
export function AccountConnector({ visible, saved }: { visible: boolean; saved: boolean }) {
  return <div className={`account-connector ${saved ? "connected" : ""}`} aria-hidden="true" style={{ visibility: visible ? "visible" : "hidden" }}><svg viewBox="0 0 100 200" preserveAspectRatio="none"><path d="M0 67 C50 67 50 50 100 50" /><circle cx="94" cy="50" r="4" /></svg></div>;
}
export function NeteaseLoginPanel({ state, busy, onOpen, onCancel }: { state?: NeteaseLoginState; busy: boolean; onOpen?: () => void; onCancel?: () => void }) {
  const waiting = state?.phase === "waiting" || state?.phase === "opening", saving = state?.phase === "saving";
  const message = state?.phase === "saved" ? state.message || "登录会话已保存" : saving ? "正在保存账号…" : waiting ? "等待扫码中…" : state?.message || "使用网易云 App 扫描官方窗口内的二维码";
  return <section className={`account-login ${state?.phase === "saved" ? "connected" : ""}`}>
    <div className="account-operation-title"><span className="account-node" /><div><h3>网易云 · 官方登录</h3><p>扫码连接，音乐继续</p></div><span className="account-method">WEB</span></div>
    <button className="account-open-login" onClick={onOpen} disabled={busy || saving || state?.phase === "opening"}><Icon name="netease" size={32} /><span><strong>{waiting ? "返回官方登录窗口" : "打开官方登录窗口"}</strong><small>在独立窗口中完成扫码登录 ↗</small></span></button>
    <div className={`account-login-status ${state?.phase === "saved" ? "account-success" : ""}`} role="status" aria-live="polite">{waiting || saving ? <span className="account-wait-dot" /> : state?.phase === "saved" ? <span className="account-success-mark">✓</span> : <span className="account-node" />}{message}</div>
    {(waiting || saving) && <button className="account-cancel" disabled={saving} onClick={onCancel}>取消登录</button>}
  </section>;
}
export function ManualCookieForm(props: MusicAccountsProps) {
  const status = props.statuses.netease, verifying = status.status === "verifying";
  const configured = status.configured ?? !["unconfigured", "unsupported"].includes(status.status);
  const loginBusy = ["opening", "waiting", "saving"].includes(props.login?.phase ?? "");
  const busy = props.busy !== null || loginBusy;
  const text = status.status === "verified" ? "已验证 · 账号有效" : verifying ? "验证中…" : configured ? "已保存/未验证" : "未配置";
  return <section className="account-manual"><div className="account-manual-heading"><h3>手动输入 Cookie</h3><span className={`mp-plat-tag account-${status.status}${status.status === "verified" ? " on" : ""}`} role="status">{text}</span></div>
    <label className="account-cookie-label">MUSIC_U<input type="password" autoComplete="off" spellCheck={false} value={props.inputs.netease} disabled={busy} placeholder="网页版 Cookie 里的 MUSIC_U 值" onChange={event => props.onInput("netease", event.target.value)} /></label>
    <div className="account-manual-actions"><button disabled={busy || verifying} onClick={() => props.onSave("netease")}>{props.busy === "netease" ? "保存中…" : "保存"}</button>{configured && <><button disabled={busy || verifying} onClick={() => props.onVerify("netease")}>重新验证</button><button className="account-clear" disabled={busy || verifying} onClick={() => props.onSave("netease", true)}>清除</button></>}</div>
    <p>Cookie 先保存在本机，在线验证独立进行。未验证表示暂时无法确认账号有效性。</p>
  </section>;
}
