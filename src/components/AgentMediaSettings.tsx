import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export function AgentMediaSettings() {
  const [key, setKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  useEffect(() => { let active = true; invoke<boolean>("agent_audio_key", { key: null }).then(v => { if (active) setHasKey(v); }).catch(() => { if (active) setMessage("音频服务设置读取失败"); }).finally(() => { if (active) setBusy(false); }); return () => { active = false; }; }, []);
  const save = async (value: string) => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try { setHasKey(await invoke<boolean>("agent_audio_key", { key: value })); setKey(""); setMessage(value ? "已保存到本机" : "已删除"); }
    catch (error) { setMessage(String(error)); }
    finally { lock.current = false; setBusy(false); }
  };
  return <div className="settings-list"><div className="setting-row">
    <div><div className="t">ElevenLabs 音频服务</div><div className="d">Work 歌曲生成与音视频转录 · 按服务用量计费。转录时将所选文件发送到 ElevenLabs。</div></div>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      {hasKey ? <><span>已配置</span><button className="btn btn-danger btn-sm" disabled={busy} onClick={() => void save("")}>删除音频密钥</button></> : <><input className="input" type="password" aria-label="ElevenLabs API Key" autoComplete="off" placeholder="ElevenLabs API Key" value={key} disabled={busy} onChange={e => setKey(e.target.value)} style={{ width: 200, minHeight: 40 }} /><button className="btn btn-primary btn-sm" disabled={busy || !key.trim()} onClick={() => void save(key.trim())}>保存音频密钥</button></>}
    </div></div>{message && <div className="setting-row" role="status">{message}</div>}</div>;
}
