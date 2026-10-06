import { useState } from "react";
import { Icon } from "../lib/icons";
import { getLockConfig, saveLockConfig, clearLockConfig, hashPassword } from "../lib/lock";

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState(false);
  const submit = async () => {
    const cfg = getLockConfig();
    const h = await hashPassword(pw);
    if (h === cfg.hash) onUnlock();
    else { setErr(true); setPw(""); }
  };
  return (
    <div className="lock-screen">
      <div className="lock-box">
        <div className="brand-logo lock-logo"><Icon name="today" size={24} /></div>
        <h2>个人工作台</h2>
        <p className="muted" style={{ marginTop: 0 }}>已锁定，请输入密码解锁</p>
        <input className="input" type="password" placeholder="口令" value={pw} autoFocus onChange={(e) => { setPw(e.target.value); setErr(false); }} onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
        {err && <p className="lock-err">密码错误，请重试</p>}
        <button className="btn btn-primary" style={{ width: "100%" }} onClick={submit}>解锁</button>
      </div>
    </div>
  );
}

export function LockSettings() {
  const [cfg, setCfg] = useState(getLockConfig());
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const setPassword = async () => {
    if (!pw) { alert("请输入口令"); return; }
    if (pw.length < 4) { alert("口令至少 4 位"); return; }
    if (pw !== pw2) { alert("两次输入不一致"); return; }
    const hash = await hashPassword(pw);
    const next = { enabled: true, hash };
    saveLockConfig(next); setCfg(next); setPw(""); setPw2("");
    alert("口令已设置，启动锁已启用");
  };
  const toggle = () => {
    const next = { ...cfg, enabled: !cfg.enabled };
    saveLockConfig(next); setCfg(next);
  };
  const clear = () => {
    if (!confirm("清除口令并关闭启动锁？")) return;
    clearLockConfig(); setCfg({ enabled: false, hash: "" });
  };
  return (
    <div className="settings-list">
      <div className="setting-row">
        <div><div className="t">启用启动锁</div><div className="d">打开应用时要求输入口令（本地口令，非加密）</div></div>
        <button className={"toggle" + (cfg.enabled && cfg.hash ? " on" : "")} onClick={toggle} role="switch" />
      </div>
      {cfg.hash ? (
        <div className="setting-row">
          <div><div className="t">修改 / 清除口令</div><div className="d">已设置口令，可修改或清除</div></div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input className="input" type="password" placeholder="新口令" style={{ width: 120, minHeight: 40 }} value={pw} onChange={(e) => setPw(e.target.value)} />
            <input className="input" type="password" placeholder="确认" style={{ width: 120, minHeight: 40 }} value={pw2} onChange={(e) => setPw2(e.target.value)} />
            <button className="btn btn-ghost btn-sm" onClick={setPassword}>修改</button>
            <button className="btn btn-danger btn-sm" onClick={clear}>清除</button>
          </div>
        </div>
      ) : (
        <div className="setting-row">
          <div><div className="t">设置口令</div><div className="d">设置后启动锁生效（至少 4 位）</div></div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input className="input" type="password" placeholder="口令" style={{ width: 120, minHeight: 40 }} value={pw} onChange={(e) => setPw(e.target.value)} />
            <input className="input" type="password" placeholder="确认" style={{ width: 120, minHeight: 40 }} value={pw2} onChange={(e) => setPw2(e.target.value)} />
            <button className="btn btn-primary btn-sm" onClick={setPassword}>设置</button>
          </div>
        </div>
      )}
    </div>
  );
}
