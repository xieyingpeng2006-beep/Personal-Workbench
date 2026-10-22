import { useEffect, useRef, useState } from "react";
import { LibraryDialog } from "./LibraryDialog";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import { fromSong, trackKey } from "../../lib/music/bridge";
import { musicService } from "../../lib/music/service";
import { lyricStore, type LyricBinding } from "../../lib/music/lyricStore";
import { parseLrc } from "../../lib/music/lrc";
import { player } from "../../lib/player";
import type { Song, Track } from "../../lib/music/types";

export function LyricTools({ song, onClose }: { song: Song; onClose: () => void }) {
  const track = fromSong(song), key = trackKey(track);
  const [query, setQuery] = useState(`${song.name} ${song.artist}`.trim());
  const [items, setItems] = useState<Track[]>([]), [preview, setPreview] = useState<LyricBinding | null>(null);
  const [busy, setBusy] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState("");
  const guard = useRef(false), mounted = useRef(false), requests = useRef(new RequestScope());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; requests.current.cancel(); }; }, []);
  const run = async (task: () => Promise<void>) => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError("");
    try { await task(); }
    catch (cause) { if (mounted.current && !(cause instanceof RequestCancelled)) setError(String(cause)); }
    finally { guard.current = false; if (mounted.current) setBusy(false); }
  };
  const search = () => run(async () => {
    if (!query.trim()) throw new Error("请输入歌名或歌手");
    const id = requests.current.start(); setPreview(null);
    const result = await musicService.search("netease", query.trim(), musicContext(requests.current, id));
    if (mounted.current) { setItems(result.items); if (!result.items.length) setError("没有找到候选歌曲，请调整关键词"); }
  });
  const choose = (candidate: Track) => run(async () => {
    const id = requests.current.start(); setPreview(null);
    const result = await musicService.previewLyrics(candidate, musicContext(requests.current, id));
    if (!parseLrc(result.lrc).length) throw new Error("这首歌暂无有效歌词，请选择其他候选");
    if (mounted.current && candidate.ref.source === "netease") setPreview({ kind: "manual_search", lrc: result.lrc, selected_source: "netease", selected_id: candidate.ref.sourceTrackId });
  });
  const pick = () => run(async () => {
    requests.current.cancel();
    const lrc = await lyricStore.pick();
    if (mounted.current && lrc !== null) {
      if (!parseLrc(lrc).length) throw new Error("文件未包含有效时间标记和歌词正文");
      setPreview({ kind: "imported_lrc", lrc, selected_source: null, selected_id: null });
    }
  });
  const commit = (binding: LyricBinding | null) => run(async () => {
    setSaving(true);
    try {
      await lyricStore.bind(track.ref, binding);
      // A committed choice applies even if its dialog has unmounted. Only
      // refresh the same song; this operation never touches the audio resource.
      if (player.song && trackKey(fromSong(player.song)) === key) void player.refreshLyrics(true);
      if (mounted.current) onClose();
    } finally { if (mounted.current) setSaving(false); }
  });
  return <LibraryDialog title="匹配与导入歌词" onClose={onClose} locked={saving || busy}>
    <p>{song.name} · {song.artist || "未知歌手"}</p>
    <form className="mp-lyric-search" onSubmit={event => { event.preventDefault(); event.stopPropagation(); void search(); }}>
      <input className="input" aria-label="歌词搜索关键词" maxLength={512} value={query} disabled={busy} onChange={event => setQuery(event.target.value)} />
      <button type="submit" className="btn btn-soft" disabled={busy}>搜索歌词</button>
      <button type="button" className="btn btn-soft" disabled={busy} onClick={() => void pick()}>导入 .lrc</button>
    </form>
    <div className="mp-lyric-candidates" aria-label="歌词候选歌曲">
      {items.map(item => <button key={trackKey(item)} disabled={busy} className={preview?.selected_id === (item.ref.source === "netease" ? item.ref.sourceTrackId : "") ? "on" : ""} onClick={() => void choose(item)}>
        <span>{item.title}</span><small>{item.artists.join(" / ")} · {item.album || "未知专辑"}{item.durationMs ? ` · ${Math.round(item.durationMs / 1000)} 秒` : ""}</small>
      </button>)}
    </div>
    {preview && <div className="mp-lyric-preview" aria-label="歌词预览"><strong>{preview.kind === "imported_lrc" ? "导入预览" : "候选歌词预览"}</strong>{parseLrc(preview.lrc).map((line, i) => <div key={i}>{line.text}</div>)}</div>}
    {busy && <p role="status">{saving ? "保存中…" : "读取歌词中…"}</p>}
    {error && <div className="mp-error" role="alert">{error}</div>}
    <div className="modal-actions">
      <button className="btn btn-soft" disabled={busy} onClick={() => void commit(null)}>恢复自动匹配</button>
      <button className="btn btn-soft" disabled={busy} onClick={onClose}>取消</button>
      <button className="btn btn-primary" disabled={busy || !preview} onClick={() => preview && void commit(preview)}>使用此歌词</button>
    </div>
  </LibraryDialog>;
}
