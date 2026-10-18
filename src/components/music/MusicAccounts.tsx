import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AccountPlatform } from "../../hooks/useMusicAccounts";
import type { AccountStatus } from "../../lib/music/types";
import type { NeteaseLoginState } from "../../hooks/useNeteaseLogin";
import { AccountPlatformList, AccountConnector, NeteaseLoginPanel, ManualCookieForm } from "./accounts/AccountParts";
import "../../styles/musicAccounts.css";

export interface MusicAccountsProps {
  statuses: Record<AccountPlatform, AccountStatus>; busy: AccountPlatform | null;
  inputs: Record<AccountPlatform, string>; onInput: (platform: AccountPlatform, value: string) => void;
  onSave: (platform: AccountPlatform, clear?: boolean) => void; onVerify: (platform: AccountPlatform) => void;
  login?: NeteaseLoginState; onOpenLogin?: () => void; onCancelLogin?: () => void; onClose?: () => void;
  accountError?: string;
}
export function MusicAccounts(props: MusicAccountsProps) {
  const [lines, setLines] = useState(true), [notice, setNotice] = useState("");
  const panel = useRef<HTMLElement>(null), close = useRef(props.onClose); close.current = props.onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) { event.preventDefault(); event.stopPropagation(); close.current?.(); }
      if (event.key !== "Tab") return;
      const nodes = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]');
      if (!nodes?.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keys, true);
    return () => { document.removeEventListener("keydown", keys, true); if (previous?.isConnected) previous.focus(); };
  }, []);
  return createPortal(<div className="music-account-overlay" onClick={event => { if (event.target === event.currentTarget) props.onClose?.(); }}>
    <section className="music-account-panel" role="dialog" aria-modal="true" aria-label="音乐账号" ref={panel} tabIndex={-1}>
      <header className="account-heading"><div><span className="account-eyebrow">ACCOUNT / CONNECTION</span><h2>连接你的音乐世界</h2><p>通过官方窗口登录，同步网易云账号会话</p></div>
        <button className="account-close" aria-label="关闭账号面板" onClick={props.onClose}>×</button></header>
      <div className="account-layout">
        <AccountPlatformList status={props.statuses.netease} saved={props.login?.phase === "saved"} onUnsupported={() => setNotice("暂不支持")} />
        <AccountConnector visible={lines} saved={props.login?.phase === "saved" || props.statuses.netease.status === "verified"} />
        <div className="account-operation" aria-label="网易云账号">
          {props.accountError && <p role="alert">{props.accountError}</p>}
          <NeteaseLoginPanel state={props.login} busy={props.busy !== null} onOpen={props.onOpenLogin} onCancel={props.onCancelLogin} />
          <ManualCookieForm {...props} />
        </div>
      </div>
      <footer className="account-footer"><span role="status">{notice || "账号凭证仅保存在本机，不展示完整 Cookie"}</span><label><input type="checkbox" checked={lines} onChange={event => setLines(event.target.checked)} />显示节点连线</label></footer>
    </section>
  </div>, document.body);
}
