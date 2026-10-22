import { useEffect, useRef, useState } from "react";
import { libraryTrack, type LibraryTrack } from "../../lib/music/library";
import { toSong } from "../../lib/music/bridge";
import { musicService } from "../../lib/music/service";
import { musicContext } from "../../lib/music/context";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { player } from "../../lib/player";
import { isDbReady } from "../../lib/db";
import { LyricTools } from "./LyricTools";

export function LibraryLyricActions({ track, disabled }: { track: LibraryTrack; disabled: boolean }) {
  const [tools, setTools] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const requests = useRef(new RequestScope()), mounted = useRef(false), guard = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; requests.current.cancel(); }; }, []);
  const reload = async () => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setNotice("");
    try {
      if (player.song?.source === "local" && player.song.id === track.id) {
        await player.refreshLyrics(true);
        if (mounted.current) setNotice("已重新读取歌词");
      } else {
        const id = requests.current.start();
        const result = await musicService.lyrics(libraryTrack(track), musicContext(requests.current, id), { force: true });
        if (mounted.current) setNotice(result.lrc ? "已重新读取歌词" : "暂无匹配歌词，可匹配或导入");
      }
    } catch (error) { if (mounted.current && !(error instanceof RequestCancelled)) setNotice(String(error)); }
    finally { guard.current = false; if (mounted.current) setBusy(false); }
  };
  return <div className="library-lyric-tools">
    <span>歌词</span>
    <div className="library-lyric-buttons">
      <button type="button" className="btn btn-soft" disabled={disabled || busy} onClick={() => void reload()}>{busy ? "读取歌词…" : "重新加载歌词"}</button>
      <button type="button" className="btn btn-soft" disabled={disabled || busy || !isDbReady()} onClick={() => setTools(true)}>匹配 / 导入歌词</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {tools && <LyricTools song={toSong(libraryTrack(track))} onClose={() => setTools(false)} />}
  </div>;
}
