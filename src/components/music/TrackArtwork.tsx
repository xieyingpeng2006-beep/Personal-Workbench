import { useEffect, useRef, useState } from "react";
import { RequestScope } from "../../lib/requests";
import { neteaseArtworkUrl } from "../../lib/music/artwork";
import type { Song } from "../../lib/music/types";

/** Artwork requests have their own lifetime; never start or reset playback. */
export function TrackArtwork({ song, revision = "" }: { song?: Pick<Song, "source" | "id" | "pic">; revision?: string }) {
  const cover = neteaseArtworkUrl(song?.pic ?? "");
  const identity = `${song?.source}:${song?.id}:${revision}:${cover}`;
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [resolved, setResolved] = useState<{ identity: string; url: string } | null>(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (!host.current) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "100px" });
    observer.observe(host.current); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || song?.source !== "local" || cover) return;
    const scope = new RequestScope(), id = scope.start();
    void scope.invoke<string | null>(id, "library_resolve_cover", { trackId: song.id }).then(url => {
      if (scope.isCurrent(id)) setResolved({ identity, url: typeof url === "string" ? url : "" });
    }).catch(() => { /* Missing artwork uses the same quiet placeholder as an empty cover. */ });
    return () => scope.cancel();
  }, [visible, identity, song?.source, song?.id, cover]);
  const url = cover || (resolved?.identity === identity ? resolved.url : "");
  return <span ref={host} className="track-artwork" aria-hidden="true">
    <span className="track-artwork-placeholder">♫</span>
    {visible && url && failed !== identity && <img key={identity} src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(identity)} />}
  </span>;
}
