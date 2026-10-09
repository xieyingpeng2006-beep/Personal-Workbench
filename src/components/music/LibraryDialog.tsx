import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { LibraryTrack } from "../../lib/music/library";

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
    const focusable = () => Array.from(node.querySelectorAll<HTMLElement>("input:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex='0']"));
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

export interface LibraryMetadata { title: string; artists: string[]; album: string | null }

export function LibraryMetadataEditor({ track, onSave, onClose }: {
  track: LibraryTrack; onSave: (metadata: LibraryMetadata) => Promise<void>; onClose: () => void;
}) {
  const [title, setTitle] = useState(track.title);
  const [artists, setArtists] = useState(track.artists.join("\n"));
  const [album, setAlbum] = useState(track.album ?? "");
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  const guard = useRef(false), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const save = async () => {
    if (guard.current) return;
    if (!title.trim()) { setError("歌曲标题不能为空"); return; }
    guard.current = true; setSaving(true); setError("");
    try {
      await onSave({ title: title.trim(), artists: [...new Set(artists.split(/\r?\n/).map(value => value.trim()).filter(Boolean))], album: album.trim() || null });
      if (mounted.current) onClose();
    } catch (cause) { if (mounted.current) setError("保存失败：" + String(cause)); }
    finally { guard.current = false; if (mounted.current) setSaving(false); }
  };
  return <LibraryDialog title="歌曲详细信息" onClose={onClose} locked={saving}>
    <p className="mp-library-file-path">{track.canonical_path}</p>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="field"><label htmlFor="library-title">标题（Title）</label><input className="input" id="library-title" maxLength={512} disabled={saving} value={title} onChange={event => setTitle(event.target.value)} /></div>
      <div className="field"><label htmlFor="library-artists">歌手（Artist，每行一位）</label><textarea className="textarea" id="library-artists" disabled={saving} value={artists} onChange={event => setArtists(event.target.value)} rows={3} /></div>
      <div className="field"><label htmlFor="library-album">专辑（Album）</label><input className="input" id="library-album" maxLength={512} disabled={saving} value={album} onChange={event => setAlbum(event.target.value)} /></div>
      <p>修改保存在曲库中，重新扫描会保留。</p>
      {error && <div className="mp-error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="btn btn-soft" disabled={saving} onClick={onClose}>取消</button><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "保存中…" : "保存"}</button></div>
    </form>
  </LibraryDialog>;
}
