import { useEffect, useRef, useState } from "react";
import { readAppIcon } from "../lib/appIconUpload";
import { AppBrandIcon } from "./AppBrandIcon";
import { type AppEntry } from "../lib/apps";

export function AppIconPicker({ app, onChange, onBusy, showToast }: {
  app: AppEntry; onChange: (data: string | undefined) => void;
  onBusy: (busy: boolean) => void; showToast: (message: string) => void;
}) {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { pending.current?.abort(); onBusy(false); }, [onBusy]);
  return <div className="app-icon-picker">
    <AppBrandIcon app={app} size={32} />
    <label className="btn btn-soft btn-sm">{busy ? "正在处理图标…" : "上传图标"}
      <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={`上传${app.name || "新应用"}图标`}
        disabled={busy} onChange={async event => {
          const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
          if (!file) return;
          pending.current?.abort(); const controller = new AbortController(); pending.current = controller;
          setBusy(true); onBusy(true);
          try { const data = await readAppIcon(file, controller.signal); if (!controller.signal.aborted) onChange(data); }
          catch (error) { if (!controller.signal.aborted) showToast(String(error)); }
          finally { if (!controller.signal.aborted) { setBusy(false); onBusy(false); } }
        }} />
    </label>
    {app.iconData && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onChange(undefined)}>恢复默认图标</button>}
    <small>PNG / JPG / WebP，≤2 MiB</small>
  </div>;
}
