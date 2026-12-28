import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { libraryInvoke, type LibraryTrack } from "../../lib/music/library";
import { LibraryLyricActions } from "./LibraryLyricActions";

export function LibraryDialog({ title, children, onClose, locked = false }: {
  title: string; children: ReactNode; onClose: () => void; locked?: boolean;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose), lock = useRef(locked);
  close.current = onClose; lock.current = locked;
  useEffect(() => {
    // Disabling every form control can move browser focus to the page body.
    // Keep the modal as the keyboard scope while a save is pending.
    if (locked) dialog.current?.focus();
  }, [locked]);
  useEffect(() => {
    const previous = document.activeElement;
    const node = dialog.current!;
    const focusable = () => Array.from(node.querySelectorAll<HTMLElement>("input:not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled), [tabindex='0']"));
    (focusable()[0] ?? node).focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault(); event.stopPropagation();
        if (!lock.current) close.current();
      } else if (event.key === "Tab") {
        const items = focusable(), first = items[0], last = items[items.length - 1];
        if (!first || (!event.shiftKey && document.activeElement === last)
          || (event.shiftKey && (document.activeElement === first || document.activeElement === node))) {
          event.preventDefault(); (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    node.addEventListener("keydown", keydown);
    return () => {
      node.removeEventListener("keydown", keydown);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return createPortal(<div className="modal-mask show mp-library-dialog-mask" onClick={event => {
    if (event.target === event.currentTarget && !locked) onClose();
  }}>
    <div className="modal mp-library-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <h3>{title}</h3>{children}
    </div>
  </div>, document.body);
}

export interface TrackInfo {
  track: LibraryTrack; bytes: number; format: string; sample_rate?: number; bitrate?: number;
  bit_depth?: number; channels?: number; sidecar: boolean; embedded: boolean; manual: boolean;
}

function AudioInfo({ track }: { track: LibraryTrack }) {
  const [info, setInfo] = useState<TrackInfo | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void libraryInvoke<TrackInfo>("library_read_tags", { trackId: track.id, apply: false, keepEdits: true })
      .then(details => { if (active && details?.track) setInfo(details); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [track.id]);
  if (!info) return <p className="mp-library-file-path">{failed ? "暂时无法读取文件参数" : "正在读取文件参数…"}</p>;
  return <p className="mp-library-file-path">{[info.format, (info.bytes / 1048576).toFixed(2) + " MiB",
    info.sample_rate && info.sample_rate + " Hz", info.bit_depth && info.bit_depth + " bit",
    info.bitrate && info.bitrate + " kbps", info.channels && info.channels + " 声道",
    info.manual && "保留手动标签"].filter(Boolean).join(" · ")}<br />
    文件歌词　{[info.sidecar && "外挂 LRC", info.embedded && "内嵌歌词"].filter(Boolean).join(" / ") || "无"}（手动绑定优先）</p>;
}

export interface LibraryMetadata { title: string; artists: string[]; album: string | null; coverToken?: string }

export function LibraryMetadataEditor({ track, onSave, onClose }: {
  track: LibraryTrack; onSave: (metadata: LibraryMetadata) => Promise<void>; onClose: () => void;
}) {
  const [title, setTitle] = useState(track.title);
  const [artists, setArtists] = useState(track.artists.join("\n"));
  const [album, setAlbum] = useState(track.album ?? "");
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  const [picking, setPicking] = useState(false), [preview, setPreview] = useState("");
  const token = useRef<string | undefined>(undefined);
  const guard = useRef(false), mounted = useRef(false);
  const discard = (value: string | undefined) => { if (value) void libraryInvoke("library_discard_cover", { token: value }).catch(console.error); };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (!guard.current) discard(token.current); }; }, []);
  const pickCover = async () => {
    if (guard.current) return;
    guard.current = true; setPicking(true); setError("");
    try {
      const selected = await libraryInvoke<{ token: string; url: string } | null>("library_pick_cover", { trackId: track.id });
      if (selected) {
        if (!mounted.current) { discard(selected.token); return; }
        discard(token.current); token.current = selected.token; setPreview(selected.url);
      }
    } catch (cause) { if (mounted.current) setError("更换封面失败：" + String(cause)); }
    finally { guard.current = false; if (mounted.current) setPicking(false); else discard(token.current); }
  };
  const save = async () => {
    if (guard.current) return;
    if (!title.trim()) { setError("歌曲标题不能为空"); return; }
    guard.current = true; setSaving(true); setError("");
    try {
      await onSave({ title: title.trim(), artists: [...new Set(artists.split(/\r?\n/).map(value => value.trim()).filter(Boolean))], album: album.trim() || null, ...(token.current ? { coverToken: token.current } : {}) });
      token.current = undefined;
      if (mounted.current) onClose();
    } catch (cause) { if (mounted.current) setError("保存失败：" + String(cause)); }
    finally { guard.current = false; if (mounted.current) setSaving(false); else discard(token.current); }
  };
  return <LibraryDialog title="歌曲详细信息" onClose={onClose} locked={saving || picking}>
    <p className="mp-library-file-path">{track.canonical_path}</p>
    <AudioInfo key={track.id} track={track} />
    <form className="library-metadata-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="field"><label htmlFor="library-title">标题（Title）</label><input className="input" id="library-title" maxLength={512} disabled={saving} value={title} onChange={event => setTitle(event.target.value)} /></div>
      <div className="field"><label htmlFor="library-artists">歌手（Artist，每行一位）</label><textarea className="textarea" id="library-artists" disabled={saving} value={artists} onChange={event => setArtists(event.target.value)} rows={3} /></div>
      <div className="field"><label htmlFor="library-album">专辑（Album）</label><input className="input" id="library-album" maxLength={512} disabled={saving} value={album} onChange={event => setAlbum(event.target.value)} /></div>
      <div className="field mp-library-cover-picker">
        {preview && <img src={preview} alt="待保存封面" width={80} height={80} />}
        <button type="button" className="btn btn-soft" disabled={saving || picking} onClick={() => void pickCover()}>{picking ? "读取图片…" : "更换封面"}</button>
        <span>{preview ? "保存后生效，重新扫描保留" : track.cover_edited ? "手动封面，重新扫描保留" : "自动提取封面 · JPEG/PNG，最大 10 MiB"}</span>
      </div>
      <LibraryLyricActions track={track} disabled={saving || picking} />
      <p>修改保存在曲库中，重新扫描会保留。</p>
      {error && <div className="mp-error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="btn btn-soft" disabled={saving || picking} onClick={onClose}>取消</button><button type="submit" className="btn btn-primary" disabled={saving || picking}>{saving ? "保存中…" : "保存"}</button></div>
    </form>
  </LibraryDialog>;
}
