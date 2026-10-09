import { useEffect, useState } from "react";
import { Icon } from "../../lib/icons";

/** Decode independently; stale loads and unmounted owners cannot publish. */
export function CoverImage({ url, identity }: { url: string; identity: string }) {
  const [loaded, setLoaded] = useState<{ identity: string; url: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    let active = true;
    const image = new Image();
    image.onload = () => {
      void (typeof image.decode === "function" ? image.decode() : Promise.resolve()).then(() => {
        if (active) setLoaded({ identity, url });
      }).catch(() => { if (active) setLoaded(null); });
    };
    image.onerror = () => { if (active) setLoaded(null); };
    image.src = url;
    return () => { active = false; image.onload = null; image.onerror = null; image.removeAttribute("src"); };
  }, [url, identity]);
  const visible = !!url && loaded?.identity === identity && loaded.url === url;
  return <>
    <div className="mp-disc-holes"><Icon name="star" size={44} /></div>
    {visible && <img className="mp-cover-ready" src={loaded.url} alt="专辑封面" decoding="async" onError={() => setLoaded(null)} />}
  </>;
}
