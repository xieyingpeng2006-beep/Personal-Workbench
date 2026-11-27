import { useEffect, useRef, useState } from "react";
import { readAppIcon } from "../lib/appIconUpload";
import { AppBrandIcon } from "./AppBrandIcon";
import { type AppEntry, normalizeAppTarget } from "../lib/apps";
import { isTauri } from "@tauri-apps/api/core";
import { validAppIcon } from "../lib/appIconUpload";
import { appIconLookup, lookupAppIcon } from "../lib/appIcons";

export function AppIconPicker({ app, onChange, onAutoChange, onBusy, showToast }: {
  app: AppEntry; onChange: (data: string | undefined) => void;
  onAutoChange: (data: string | undefined, target: string) => void;
  onBusy: (busy: boolean) => void; showToast: (message: string) => void;
}) {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false), [autoStatus, setAutoStatus] = useState("");
  const [retry, setRetry] = useState(0);
  const requestedRetry = useRef(0);
  const callbacks = useRef({onAutoChange,onBusy}); callbacks.current={onAutoChange,onBusy};
  useEffect(() => { onBusy(busy || autoBusy); }, [busy,autoBusy,onBusy]);
  const { target, localName } = appIconLookup(app);
  const hasAutomatic = normalizeAppTarget(app.autoIconTarget ?? "") === target && validAppIcon(app.autoIconData);
  useEffect(() => {
    const refresh = retry !== requestedRetry.current;
    if (!target || app.iconData || (hasAutomatic && !refresh) || !isTauri()) return;
    requestedRetry.current = retry;
    let active=true;
    setAutoBusy(true);setAutoStatus("正在识别应用图标…");
    const timer=setTimeout(()=>{
      void lookupAppIcon(target, localName, refresh).then(data=>{
        if(!active)return;
        if(validAppIcon(data)){callbacks.current.onAutoChange(data,target);setAutoStatus("已识别应用图标");}
        else setAutoStatus("未获取到图标，使用默认图标或手动上传");
      }).catch(()=>{if(active)setAutoStatus("暂时无法获取图标，使用默认图标或手动上传");})
        .finally(()=>{if(active)setAutoBusy(false);});
    },500);
    return()=>{active=false;clearTimeout(timer);setAutoBusy(false);};
  },[target,localName,app.iconData,hasAutomatic,retry]);
  useEffect(() => () => { pending.current?.abort(); onBusy(false); }, [onBusy]);
  return <div className="app-icon-picker">
    <AppBrandIcon app={app} size={32} lookup={false} />
    <label className="btn btn-soft btn-sm">{busy ? "正在处理图标…" : "上传图标"}
      <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={`上传${app.name || "新应用"}图标`}
        disabled={busy} onChange={async event => {
          const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
          if (!file) return;
          pending.current?.abort(); const controller = new AbortController(); pending.current = controller;
          setBusy(true);
          try { const data = await readAppIcon(file, controller.signal); if (!controller.signal.aborted) onChange(data); }
          catch (error) { if (!controller.signal.aborted) showToast(String(error)); }
          finally { if (!controller.signal.aborted) { setBusy(false); } }
        }} />
    </label>
    {app.iconData && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onChange(undefined)}>恢复默认图标</button>}
    <small>PNG / JPG / WebP，≤2 MiB</small>
    {autoStatus&&<small role="status">{autoStatus}</small>}
    {target && !app.iconData && !autoBusy && (hasAutomatic || autoStatus) && isTauri() &&
      <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRetry(value => value + 1)}>重新识别图标</button>}
  </div>;
}
