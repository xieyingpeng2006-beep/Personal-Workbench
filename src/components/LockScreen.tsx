import { useRef, useState, type FormEvent } from "react";
import { Icon } from "../lib/icons";
import { getLockConfig, saveLockConfig, clearLockConfig, hashPassword } from "../lib/lock";
import "../styles/lockScreen.css";

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [pw, setPw] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const pending = useRef(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current || !pw) return;
    pending.current = true;
    setChecking(true);
    setVisible(false);
    setError("");
    let matches = false;
    try {
      const hash = await hashPassword(pw);
      matches = hash === getLockConfig().hash;
      if (!matches) {
        setPw("");
        setError("口令有误，请重试。");
      }
    } catch {
      setError("暂时无法验证口令，请重试。");
    } finally {
      pending.current = false;
      setChecking(false);
    }
    if (matches) onUnlock();
    else inputRef.current?.focus();
  };

  return (
    <main className="lock-screen" aria-labelledby="lock-title">
      <div className="lock-box">
        <div className="lock-identity">
          <div className="lock-brand"><Icon name="workspace" size={19} />个人工作台</div>
          <div className="lock-art" aria-hidden="true">
            <div className="lock-orbit" />
            <div className="lock-emblem"><Icon name="lock" size={44} /></div>
          </div>
        </div>
        <form className="lock-form" onSubmit={submit}>
          <div className="lock-heading">
            <p className="lock-status"><Icon name="shield" size={15} />应用已锁定</p>
            <h1 id="lock-title">解锁工作台</h1>
            <p className="lock-description">输入启动口令，返回个人工作台。</p>
          </div>
          <label className="lock-label" htmlFor="lock-password">启动口令</label>
          <div className="lock-field" data-invalid={!!error}>
            <Icon name="key" size={18} />
            <input id="lock-password" name="password" ref={inputRef} autoFocus
              type={visible ? "text" : "password"} autoComplete="current-password"
              autoCapitalize="none" spellCheck={false} readOnly={checking}
              placeholder="输入口令" value={pw} aria-invalid={!!error}
              aria-describedby={error ? "lock-error" : undefined}
              onChange={event => { setPw(event.target.value); setError(""); }} />
            <button className="lock-visibility" type="button" disabled={checking}
              aria-label={visible ? "隐藏口令" : "显示口令"}
              title={visible ? "隐藏口令" : "显示口令"}
              onClick={() => setVisible(value => !value)}>
              <Icon name={visible ? "eye-off" : "eye"} size={18} />
            </button>
          </div>
          <p className="lock-error" id="lock-error" role="status">
            {error && <><Icon name="alert" size={15} />{error}</>}
          </p>
          <button className="lock-submit" type="submit" disabled={!pw || checking}>
            {checking ? "正在验证…" : "解锁"}<Icon name="next" size={17} />
          </button>
        </form>
      </div>
    </main>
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
