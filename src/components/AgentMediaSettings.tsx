import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export function AgentMediaSettings() {
  const [key, setKey] = useState("");
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    void invoke<boolean>("agent_audio_key", { key: null })
      .then(configured => { if (active) setHasKey(configured); })
      .catch(() => { if (active) setMessage("音频服务设置读取失败。"); });
    return () => { active = false; };
  }, [loadAttempt]);
  const save = async (value: string) => {
    if (lock.current || hasKey === null) return;
    lock.current = true; setBusy(true);
    try { setHasKey(await invoke<boolean>("agent_audio_key", { key: value })); setKey(""); setMessage(value ? "已保存到本机" : "已删除"); }
    catch { setMessage(value ? "音频密钥保存失败，请重试。" : "音频密钥删除失败，请重试。"); }
    finally { lock.current = false; setBusy(false); }
  };
  return <section className="uc-panel" aria-label="ElevenLabs 音频服务">
    <div className="uc-section-head"><h2>ElevenLabs 音频服务</h2>
      <p>用于 Work 歌曲生成与音视频转录，按服务用量计费。转录会将所选文件发送到 ElevenLabs。</p>
    </div>
    {hasKey === null ? <div className="uc-row" role="status">
      {message || "正在读取音频密钥状态…"}
      {message && <button type="button" className="btn btn-soft btn-sm" onClick={() => { setMessage(""); setLoadAttempt(v => v + 1); }}>重试读取</button>}
    </div> : <>
      {hasKey ? <div className="uc-row"><span className="uc-muted">已配置</span>
        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void save("")}>删除音频密钥</button>
      </div> : <form className="uc-fields" onSubmit={event => {
        event.preventDefault();
        if (key.trim()) void save(key.trim());
      }}>
        <label>ElevenLabs API Key
          <input type="password" autoComplete="off" value={key} disabled={busy} onChange={e => setKey(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !key.trim()}>保存音频密钥</button>
      </form>}
      {message && <p className="uc-muted" role="status">{message}</p>}
    </>}
  </section>;
}
