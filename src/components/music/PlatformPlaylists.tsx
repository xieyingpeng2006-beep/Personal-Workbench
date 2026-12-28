import { useEffect, useRef, useState } from "react";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import { musicService } from "../../lib/music/service";
import { musicSourceLabels, type Playlist, type SourceId } from "../../lib/music/types";
import { LocalPlaylists } from "./LocalPlaylists";
import type { LocalPlaylist } from "../../lib/music/playlists";
import { Icon } from "../../lib/icons";
import { MusicPlatformIcon, MusicSourceIcon } from "./MusicPlatformIcon";
import { TrackArtwork } from "./TrackArtwork";
import { LibraryDialog } from "./LibraryDialog";

const playlistPlatforms = ["netease", "kugou", "qqmusic", "local"] as const;

export type PlaylistScope = SourceId | "combined";

/** 从 QQ 音乐歌单链接、分享文案或纯数字 ID 提取有效歌单 ID。 */
export function parseQqPlaylistId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^\d{5,20}$/.test(trimmed)) return trimmed;
  const patterns = [
    /y\.qq\.com\/n\/ryqq\/playlist\/(\d{5,20})/i,
    /[?&]id=(\d{5,20})/i,
    /playlist\/(\d{5,20})/i,
    /taoge\.html\?[^#\s]*id=(\d{5,20})/i,
    /(\d{7,20})/,
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function PlatformPlaylists({ initialSource = "local", onSourceChange, onOpen, onOpenLocal, onOpenAccounts, showToast }: {
  initialSource?: PlaylistScope; onSourceChange?: (source: PlaylistScope) => void;
  onOpen: (playlist: Playlist) => void; showToast?: (text: string) => void;
  onOpenLocal?: (playlist: LocalPlaylist) => void;
  onOpenAccounts?: (platform: "netease" | "kugou" | "qqmusic") => void;
}) {
  const [uncontrolledSource, setSource] = useState(initialSource);
  const source = onSourceChange ? initialSource : uncontrolledSource;
  const switchSource = onSourceChange ?? setSource;
  return <><div className="mp-playlist-tabs mp-all-playlist-tabs" role="tablist" aria-label="歌单平台">
    <button type="button" role="tab" aria-label="综合歌单" aria-selected={source === "combined"} data-platform="combined" className="music-source-pill" onClick={() => switchSource("combined")}>
      <span className="music-local-icon" aria-hidden="true"><Icon name="sparkles" size={14} /></span><span>综合</span>
    </button>
    {playlistPlatforms.map(id => <button key={id} type="button" role="tab" aria-label={musicSourceLabels[id] + "歌单"}
      aria-selected={source === id} data-platform={id} className="music-source-pill" onClick={() => switchSource(id)}>
      <MusicSourceIcon source={id} size={16} /><span>{musicSourceLabels[id]}</span>
    </button>)}
  </div>{source === "combined" || source === "local"
    ? <LocalPlaylists key={source} combined={source === "combined"} showToast={showToast} onOpen={onOpenLocal} onOpenAccounts={onOpenAccounts} />
    : <RemotePlaylists key={source} source={source} onOpen={onOpen} onOpenAccounts={onOpenAccounts} />}</>;
}

function RemotePlaylists({ source, onOpen, onOpenAccounts }: {
  source: Exclude<SourceId, "local">;
  onOpen: (playlist: Playlist) => void;
  onOpenAccounts?: (platform: "netease" | "kugou" | "qqmusic") => void;
}) {
  const [rows, setRows] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  const [qqLinkOpen, setQqLinkOpen] = useState(false);
  const [qqLinkInput, setQqLinkInput] = useState("");
  const [qqLinkError, setQqLinkError] = useState("");
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => musicService.onAccountChanged(id => { if (id === source && mounted.current) setRevision(v => v + 1); }), [source]);
  useEffect(() => {
    const scope = new RequestScope(), id = scope.start(), ctx = musicContext(scope, id);
    setLoading(true); setError(""); setRows([]);
    const task = musicService.playlists(source, ctx);
    void task.then(items => { if (scope.isCurrent(id)) setRows(items.map(row => ({ ...row, source }))); })
      .catch(cause => { if (scope.isCurrent(id) && !(cause instanceof RequestCancelled)) setError(String(cause)); })
      .finally(() => { if (scope.isCurrent(id)) setLoading(false); });
    return () => scope.cancel();
  }, [source, revision]);

  const openByQqLink = () => {
    const id = parseQqPlaylistId(qqLinkInput);
    if (!id) {
      setQqLinkError("未识别到有效的 QQ 音乐歌单链接或纯数字 ID");
      return;
    }
    setQqLinkOpen(false);
    setQqLinkInput("");
    setQqLinkError("");
    onOpen({ id, name: `QQ 音乐歌单 ${id}`, trackCount: 0, source: "qqmusic" });
  };

  return <div className="mp-pls-sheet">
    <div className="mp-list-head mp-playlist-tools">
      {source === "qqmusic" && (
        <button type="button" onClick={() => { setQqLinkError(""); setQqLinkOpen(true); }}>
          <Icon name="link" size={13} /><span>链接/ID打开</span>
        </button>
      )}
      <button type="button" onClick={() => setRevision(v => v + 1)} disabled={loading}>刷新</button>
    </div>
    <div className="mp-list-body">
      {loading && <p className="mp-lyric-empty" role="status">正在加载歌单…</p>}
      {error && (
        <div className="mp-remote-empty-card" data-platform={source} role="alert">
          <MusicPlatformIcon platform={source} size={28} />
          <p>{error}</p>
          <div className="mp-remote-empty-actions">
            {onOpenAccounts && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenAccounts(source)}>连接{musicSourceLabels[source]}账号</button>
            )}
            <button type="button" className="btn btn-soft btn-sm" onClick={() => setRevision(v => v + 1)}>重试</button>
          </div>
        </div>
      )}
      {!loading && !error && !rows.length && <p className="mp-lyric-empty">暂无歌单</p>}
      {rows.map(row => <div className="mp-list-item" key={row.id} role="button" tabIndex={0} onClick={() => onOpen(row)}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(row); } }}>
        <span className="mp-list-name"><TrackArtwork song={{ source, id: row.id, pic: row.coverImgUrl ?? "" }} /><span>{row.name}</span></span>
        <span className="mp-list-artist">{row.trackCount} 首</span>
      </div>)}
    </div>
    {qqLinkOpen && (
      <LibraryDialog title="打开 QQ 音乐歌单" onClose={() => setQqLinkOpen(false)}>
        <p className="mp-save-tip">支持粘贴 y.qq.com 歌单链接、分享文案或纯数字歌单 ID 直接打开查看与播放。</p>
        <form onSubmit={e => { e.preventDefault(); openByQqLink(); }}>
          <input className="input" aria-label="QQ 音乐歌单链接或 ID" placeholder="https://y.qq.com/n/ryqq/playlist/... 或纯数字 ID"
            value={qqLinkInput} onChange={e => { setQqLinkInput(e.target.value); setQqLinkError(""); }} autoFocus />
          {qqLinkError && <div role="alert" className="mp-error" style={{ marginTop: 8 }}>{qqLinkError}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-soft" onClick={() => setQqLinkOpen(false)}>取消</button>
            <button type="submit" className="btn btn-primary" disabled={!qqLinkInput.trim()}>打开歌单</button>
          </div>
        </form>
      </LibraryDialog>
    )}
  </div>;
}
