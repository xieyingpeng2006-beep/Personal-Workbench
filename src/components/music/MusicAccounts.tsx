import type { AccountPlatform } from "../../hooks/useMusicAccounts";
import type { AccountStatus } from "../../lib/music/types";
const platforms = [
  { id: "netease", label: "网易云", placeholder: "网页版 Cookie 里的 MUSIC_U 值" },
  { id: "kugou", label: "酷狗", placeholder: "酷狗网页版 Cookie（可选，提升直链成功率）" },
  { id: "qqmusic", label: "QQ音乐", placeholder: "QQ音乐完整 Cookie（uin / qqmusic_key）" },
] as const;
export function MusicAccounts(props: {
  statuses: Record<AccountPlatform, AccountStatus>; busy: AccountPlatform | null;
  inputs: Record<AccountPlatform, string>; onInput: (platform: AccountPlatform, value: string) => void;
  onSave: (platform: AccountPlatform, clear?: boolean) => void; onVerify: (platform: AccountPlatform) => void;
}) {
  return <div className="mp-cookie">{platforms.map(({ id, label, placeholder }) => {
    const status = props.statuses[id];
    const configured = status.configured ?? !["unconfigured", "unsupported"].includes(status.status);
    const verifying = status.status === "verifying", busy = props.busy !== null;
    const text = status.status === "verified" ? "已验证 · 账号有效" : verifying ? "验证中…" : configured ? "已保存/未验证" : "未配置";
    return <div className="mp-cookie-row" key={id} aria-label={`${label}账号`}>
      <span className="mp-cookie-plat">{label}</span>
      <span role="status" aria-live="polite" className={`mp-plat-tag account-${status.status}${status.status === "verified" ? " on" : ""}`}>
        {verifying && <span className="mp-account-spinner" aria-hidden="true" />}{text}
      </span>
      <input type="password" autoComplete="off" value={props.inputs[id] ?? ""} disabled={busy} placeholder={placeholder} onChange={event => props.onInput(id, event.target.value)} />
      <button className="mp-go" disabled={busy || verifying} onClick={() => props.onSave(id)}>{props.busy === id ? "保存中…" : "保存"}</button>
      {configured && <>
        <button className="mp-go" disabled={busy || verifying} onClick={() => props.onVerify(id)}>重新验证</button>
        <button className="mp-go mp-cookie-clear" disabled={busy || verifying} onClick={() => props.onSave(id, true)}>清除</button>
      </>}
    </div>;
  })}<div className="mp-account-hint">Cookie 先保存在本机，在线验证独立进行。未验证表示暂时无法确认账号有效性。</div></div>;
}
