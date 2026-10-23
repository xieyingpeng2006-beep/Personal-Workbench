import { MusicPlatformIcon } from "../MusicPlatformIcon";
import type { AccountStatus } from "../../../lib/music/types";
import type { NeteaseLoginState } from "../../../hooks/useNeteaseLogin";
import type { MusicAccountsProps } from "../MusicAccounts";

export function AccountPlatformList({ status, saved, onUnsupported, platform = "netease", onPlatform, kugou, qqmusic }: { status: AccountStatus; kugou?: AccountStatus; qqmusic?: AccountStatus; platform?: "netease" | "kugou" | "qqmusic"; onPlatform?: (platform: "netease" | "kugou" | "qqmusic") => void; saved?: boolean; onUnsupported: () => void }) {
  const text = status.status === "verified" ? "已登录" : saved && platform === "netease" ? "会话已保存" : status.configured ? "待验证" : "未登录";
  const kugouText = kugou?.status === "verified" ? "已登录" : kugou?.status === "verifying" ? "验证中…" : saved && platform === "kugou" ? "会话已保存" : kugou?.configured ? "已保存/未验证" : "未登录";
  return <nav className="account-platforms" aria-label="音乐平台"><span className="account-eyebrow">音乐平台</span>
    <button className={`account-platform ${platform === "netease" ? "selected" : ""} ${(platform === "netease" && saved) || status.status === "verified" ? "connected" : ""}`} aria-current={platform === "netease"} onClick={() => onPlatform?.("netease")}><span className="account-logo"><MusicPlatformIcon platform="netease" size={32} decorative /></span><strong>网易云音乐</strong><span className="account-state">{text}</span></button>
    <button data-platform="kugou" className={`account-platform ${platform === "kugou" ? "selected" : ""} ${(platform === "kugou" && saved) || kugou?.status === "verified" ? "connected" : ""}`} aria-current={platform === "kugou"} onClick={() => onPlatform?.("kugou")}><span className="account-logo"><MusicPlatformIcon platform="kugou" size={32} decorative /></span><strong>酷狗音乐</strong><span className="account-state">{kugouText}</span></button>
    <button data-platform="qqmusic" className={`account-platform ${platform === "qqmusic" ? "selected" : ""} ${qqmusic?.status === "verified" ? "connected" : ""}`} aria-current={platform === "qqmusic"} onClick={() => onPlatform?.("qqmusic")}><span className="account-logo"><MusicPlatformIcon platform="qqmusic" size={32} decorative /></span><strong>QQ 音乐</strong><span className="account-state">{qqmusic?.status === "verified" ? "已登录" : qqmusic?.status === "verifying" ? "验证中…" : qqmusic?.configured ? "已保存/未验证" : "未登录"}</span></button>
    <button className="account-platform placeholder" onClick={onUnsupported}><span className="account-placeholder-icon">+</span><strong>更多平台</strong><span className="account-state">暂未接入</span></button>
    <p className="account-platform-note">选择官方登录或手动导入<br />随时管理你的账号连接</p>
  </nav>;
}
export function NeteaseLoginPanel({ state, busy, onOpen, onCancel, platform = "netease", verified = false }: { platform?: "netease" | "kugou" | "qqmusic"; verified?: boolean; state?: NeteaseLoginState; busy: boolean; onOpen?: () => void; onCancel?: () => void }) {
  const waiting = state?.phase === "waiting" || state?.phase === "opening", saving = state?.phase === "saving";
  const showVerified = verified && (!state || state.phase === "idle" || state.phase === "saved");
  const connected = showVerified || state?.phase === "saved";
  const message = showVerified ? "账号已验证 · 会话有效" : state?.phase === "saved" ? state.message || "登录会话已保存" : saving ? "正在保存账号…" : waiting ? (state?.message || "等待扫码中…") : state?.message || (platform === "qqmusic" ? "在官方窗口选择 QQ 或微信扫码登录" : platform === "kugou" ? "使用酷狗 App 扫码，或在官方窗口切换手机登录" : "使用网易云 App 扫描官方窗口内的二维码");
  return <section className={`account-login ${connected ? "connected" : ""}`}>
    <div className="account-operation-title"><div><h3>{platform === "qqmusic" ? "QQ音乐" : platform === "kugou" ? "酷狗" : "网易云"} · 官方登录</h3><p>扫码连接，音乐继续</p></div><span className="account-method">WEB</span></div>
    <button className="account-open-login" onClick={onOpen} disabled={busy || saving || state?.phase === "opening"}><MusicPlatformIcon platform={platform} size={38} decorative /><span><strong>{waiting ? "返回官方登录窗口" : "打开官方登录窗口"}</strong><small>在独立窗口中完成扫码登录 ↗</small></span></button>
    <div className={`account-login-status ${connected ? "account-success" : ""}`} role="status" aria-live="polite">{waiting || saving ? <span className="account-wait-dot" /> : connected ? <span className="account-success-mark">✓</span> : null}{message}</div>
    {(waiting || saving) && <button className="account-cancel" disabled={saving} onClick={onCancel}>取消登录</button>}
  </section>;
}
export function ManualCookieForm(props: MusicAccountsProps) {
  const platform = props.platform ?? "netease";
  const status = props.statuses[platform] ?? { status: "unconfigured" }, verifying = status.status === "verifying";
  const configured = status.configured ?? !["unconfigured", "unsupported"].includes(status.status);
  const loginBusy = ["opening", "waiting", "saving"].includes(props.login?.phase ?? "");
  const busy = props.busy !== null || loginBusy;
  const text = status.status === "verified" ? "已验证 · 账号有效" : verifying ? "验证中…" : configured ? "已保存/未验证" : "未配置";
  return <section className="account-manual"><div className="account-manual-heading"><h3>手动输入 Cookie</h3><span className={`mp-plat-tag account-${status.status}${status.status === "verified" ? " on" : ""}`} role="status">{text}</span></div>
    <label className="account-cookie-label">{platform === "qqmusic" ? "QQ音乐网页 Cookie" : platform === "kugou" ? "酷狗网页 Cookie" : "MUSIC_U"}<input type="password" autoComplete="off" spellCheck={false} value={props.inputs[platform] ?? ""} disabled={busy} placeholder={platform === "qqmusic" ? "含 uin 与 qqmusic_key 的官方网页 Cookie" : platform === "kugou" ? "含 KuGoo 的完整官方网页 Cookie" : "网页版 Cookie 里的 MUSIC_U 值"} onChange={event => props.onInput(platform, event.target.value)} /></label>
    <div className="account-manual-actions"><button disabled={busy || verifying} onClick={() => props.onSave(platform)}>{props.busy === platform ? "保存中…" : "保存"}</button>{configured && <><button disabled={busy || verifying} onClick={() => props.onVerify(platform)}>重新验证</button><button className="account-clear" disabled={busy || verifying} onClick={() => props.onSave(platform, true)}>清除</button></>}</div>
    <p>{status.status === "verified" ? "账号已通过官方会话验证，凭证仅保存在本机。" : "Cookie 先保存在本机，在线验证独立进行。未验证表示暂时无法确认账号有效性。"}</p>
  </section>;
}
